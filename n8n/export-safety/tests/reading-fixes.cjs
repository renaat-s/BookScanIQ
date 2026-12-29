// Checks how one AI answer is tidied, on many ways of printing the numbers.   Usage: node reading-fixes.cjs
const { tidyAnswer } = require("../patch-reading-fixes.cjs");
let failed = 0;
const ok = (n, c, i) => { console.log(c ? "PASS" : "FAIL", n, c ? "" : JSON.stringify(i)); if (!c) failed++; };
const number = (n, text) => tidyAnswer({ "Invoice Number": n }, text === undefined ? undefined : { pages: [{ index: 0, markdown: text }] })["Invoice Number"];
for (const [name, n, text, want] of [
  ["lines", "2080-8093-2987", "Invoice number 9BF0758D-21008220\nReceipt number 2080-8093-2987", "9BF0758D-21008220"],
  ["receipt number first", "R-551", "Receipt no. R-551\nInvoice no: INV/77-1", "INV/77-1"],
  ["table and bold", "R-551", "| **Invoice number** | INV-771 |\n| **Receipt number** | R-551 |", "INV-771"],
  ["printed with a different hyphen", "2080-8093-2987", "Invoice number AB-1001\nReceipt number 2080-80932987", "AB-1001"],
  ["the same invoice number printed twice", "R-551", "Invoice number AB-1001\nReceipt # R-551\nInvoice number AB-1001", "AB-1001"],
  ["already the invoice number", "AB-1001", "Invoice number AB-1001\nReceipt number R-551", "AB-1001"],
  ["several invoices on one receipt: left alone", "R-551", "Receipt number R-551\nInvoice number AB-1001\nInvoice number AB-1002", "R-551"],
  ["no invoice number printed", "R-551", "Receipt number R-551", "R-551"],
  ["headings without a value next to them: left alone", "R-551", "Invoice number | Receipt number\nAB-1001 | R-551", "R-551"],
  ["an order number is not a receipt number", "O-42", "Order O-42\nInvoice number AB-1001", "O-42"],
  ["a photo has no text", "R-551", undefined, "R-551"],
  ["leading #", "#7053172204", "Order #7053172204", "7053172204"],
  ["a number containing none", "NONE-77", "", "NONE-77"],
]) ok(name, number(n, text) === want, number(n, text));
for (const x of ["null", "NULL", " null ", '"null"', "undefined", "N/A", "None"]) ok(`${JSON.stringify(x)} becomes empty`, tidyAnswer({ "Invoice Vendor": x })["Invoice Vendor"] === null, x);
for (const x of ["Null & Sons", "Nonesuch Ltd", "株式会社サンプル", "Ооо Ромашка", "£", "0.00"]) ok(`${x} is kept`, tidyAnswer({ "Invoice Vendor": x })["Invoice Vendor"] === x, x);
ok("yes/no answers and empty ones are untouched", JSON.stringify(tidyAnswer({ a: false, b: null, c: true })) === '{"a":false,"b":null,"c":true}' && JSON.stringify(tidyAnswer({})) === "{}" && tidyAnswer(null) === null, "");
console.log(failed ? `${failed} FAILED` : "ALL PASSED"); process.exit(failed ? 1 : 0);

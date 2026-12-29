// Payment Guard on its own: no network, no database. Every account number here is made up. Usage: node payment-guard.cjs
const path = require("path"), repo = path.join(__dirname, "../../.."), esbuild = require(path.join(process.env.TOOLS || path.join(repo, "node_modules"), "esbuild"));
const load = (file) => { const { outputFiles } = esbuild.buildSync({ entryPoints: [path.join(repo, file)], bundle: true, write: false, format: "cjs", platform: "node", alias: { "@": path.join(repo, "src") } }); const m = { exports: {} }; new Function("module", "exports", "require", outputFiles[0].text)(m, m.exports, require); return m.exports; };
const { accountsIn, announcesChange, seal, guard } = load("supabase/functions/_shared/payment-guard.ts");
let failed = 0, n = 0;
const ok = (name, pass, got) => { n++; if (!pass) failed++; console.log(pass ? "PASS" : "FAIL", name, pass ? "" : JSON.stringify(got)); };
const reads = (name, text, ...want) => { const got = accountsIn(text).map((a) => `${a.kind}:${a.number}`); ok(`reads ${name}`, JSON.stringify(got) === JSON.stringify(want), got); };

(async () => {
  // Finding bank details
  const UK = "UK:20000055779911";
  reads("a sort code and account number", "Pay by bank transfer\nSort code: 20-00-00\nAccount number: 55779911", UK);
  reads("them the other way round", "Account No. 55779911  Sort Code 20 00 00", UK);
  reads("a table", "Bank Sort Code Account Number\nBarclays 20-00-00 55779911", UK);
  reads("no dashes, and a split account number", "Sort code 200000 A/C No: 5577 9911", UK);
  reads("long dashes", "Sort code 20\u201300\u201300 Account 55779911", UK);
  reads("a UK IBAN as the same account", "IBAN GB33 BUKB 2020 1555 5555 55", "UK:20201555555555");
  reads("both forms once", "Sort code 20-20-15 Account number 55555555 IBAN: GB33BUKB20201555555555 BIC BUKBGB22", "UK:20201555555555");
  reads("a German IBAN followed by other words", "IBAN: DE89 3704 0044 0532 0130 00 BIC COBADEFF XXX", "IBAN:DE89370400440532013000");
  reads("a US routing number", "Routing number: 021000021\nAccount number: 000123456789", "US:021000021000123456789");
  reads("an Australian BSB", "BSB: 062-000 Account number: 12345678", "AU:06200012345678");
  reads("an account with an international code", "SWIFT: DBSSSGSG\nAccount number: 003-123456-7", "SWIFT:DBSSSGSG0031234567");
  reads("two accounts", "GBP: Sort code 20-00-00 Account number 55779911\n\n" + "x ".repeat(120) + "EUR: IBAN DE89370400440532013000", "IBAN:DE89370400440532013000", UK);
  for (const [name, text] of [["an IBAN with a wrong digit", "IBAN DE89 3704 0044 0532 0130 01"], ["a customer account number", "Your account number: 85001234\nInvoice INV-20000000"], ["a hidden account", "Sort code 20-00-00 Account ****9911"],
    ["dates and totals", "Invoice 12-05-26 Total £55779911.00"], ["a routing number that doesn't add up", "Routing number 123456789 Account number 12345678"], ["nothing", ""]]) reads(`nothing in ${name}`, text);

  for (const t of ["Please note our bank details have changed.", "We have updated our bank account details", "NEW BANK DETAILS below", "Please use the revised banking information"]) ok(`announces: ${t}`, announcesChange(t), "");
  for (const t of ["We will never email you to say our bank details have changed.", "If you are told our bank details have changed, call us.", "Our bank details won't change. Beware of fraud: new bank details are suspicious", "Update your payment method", "Bank details: Barclays"]) ok(`doesn't announce: ${t}`, !announcesChange(t), "");

  // Keeping them
  const U = "user-1", A = await seal(accountsIn("Sort code 20-00-00 Account number 55779911"), "secret", U), B = await seal(accountsIn("Sort code 30-00-00 Account number 44668822"), "secret", U);
  ok("only the last four digits can be read back", A[0].last4 === "9911" && !JSON.stringify(A).includes("55779911") && !JSON.stringify(A).includes("200000"), A);
  ok("another user, or another secret, gives another fingerprint", new Set([A[0].print, (await seal(accountsIn("Sort code 20-00-00 Account number 55779911"), "secret", "user-2"))[0].print, (await seal(accountsIn("Sort code 20-00-00 Account number 55779911"), "other", U))[0].print]).size === 3, "");

  // Comparing
  const day = 86400000, T = Date.UTC(2026, 10, 1);
  const doc = (o) => ({ fileId: "x", vendor: "Acme Tools Ltd", sender: "Acme <accounts@acmetools.com>", at: T, purchase: true, accounts: A, kind: "invoice", ...o });
  const old = (o) => doc({ fileId: "old", ...o }), now = (o) => doc({ fileId: "new", at: T + 30 * day, ...o });
  const of = (docs, id = "new", me = "me@mybiz.com") => Object.fromEntries(guard(docs, me).get(id).map((c) => [c.id, c]));
  const is = (name, id, want, docs, me) => { const r = of(docs, "new", me); ok(`${id} ${want}: ${name}`, r[id].result === want, r); return r[id].reason; };

  is("the same account again", "payment", "pass", [old(), now()]);
  const why = is("a changed account", "payment", "fail", [old(), now({ accounts: B })]);
  ok("it says which, by the last four digits", /ending 8822/.test(why) && /ended 9911/.test(why), why);
  ok("and mentions a new address", /different address, evil\.com/.test(is("changed account and address", "payment", "fail", [old(), now({ accounts: B, sender: "Acme <x@evil.com>" })])), "");
  is("a changed account beside the old one", "payment", "fail", [old(), now({ accounts: [...A, ...B] })]);
  is("one of two known accounts", "payment", "pass", [old({ accounts: [...A, ...B] }), now()]);
  is("the first ever seen", "payment", "unclear", [now()]);
  is("a first account that says it is new", "payment", "fail", [now({ announces: true })]);
  is("a known account in a mail about new details", "payment", "pass", [old(), now({ announces: true })]);
  ok("a supplier that never asked for a transfer", /hasn't shown bank details before/.test(is("until now", "payment", "unclear", [old({ accounts: [] }), now()])), "");
  is("no bank details", "payment", "pass", [old(), now({ accounts: [] })]);
  is("name written another way", "payment", "fail", [old(), now({ vendor: "ACME TOOLS, Inc.", accounts: B })]);
  is("a longer form of the name", "payment", "fail", [old({ vendor: "Anthropic, PBC" }), now({ vendor: "Anthropic Ireland, Limited", accounts: B })]);
  is("British Gas and British Telecom are different", "payment", "unclear", [old({ vendor: "British Gas" }), now({ vendor: "British Telecom", accounts: B })]);
  is("no supplier name", "payment", "unclear", [old(), now({ vendor: null })]);
  is("money coming in", "payment", "pass", [old(), now({ purchase: false, accounts: B })]);
  is("a photo of an invoice", "payment", "unclear", [old(), now({ accounts: null, photo: true })]);
  is("a photo of a receipt", "payment", "pass", [old(), now({ accounts: null, photo: true, kind: "receipt" })]);
  is("a changed server key isn't a changed account", "payment", "pass", [old(), now({ accounts: A.map((a) => ({ ...a, by: "later", print: "zzz" })) })]);
  is("a changed server key still notices a change", "payment", "fail", [old(), now({ accounts: B.map((a) => ({ ...a, by: "later" })) })]);
  // What it learns from
  const bad = doc({ fileId: "bad", at: T + 10 * day, accounts: B });
  is("a warned-about account never becomes trusted by itself", "payment", "fail", [old(), bad, now({ accounts: B })]);
  is("it does once the user says it is genuine", "payment", "pass", [old(), { ...bad, answer: "genuine" }, now({ accounts: B })]);
  is("the old account stays known after that", "payment", "pass", [old(), { ...bad, answer: "genuine" }, now()]);
  is("a first account called wrong isn't trusted", "payment", "unclear", [old({ answer: "suspicious" }), now()]);
  ok("the order of arrival counts, not the order given", of([now({ accounts: B }), old()]).payment.result === "fail" && of([now({ accounts: B }), old()], "old").payment.result === "unclear", "");

  // Senders
  is("the usual address", "sender", "pass", [old(), now()]);
  is("another part of the same domain", "sender", "pass", [old(), now({ sender: "<bill@mail.acmetools.com>" })]);
  for (const d of ["acrnetools.com", "acmetoo1s.com", "acme-tools.com", "acmetool.com", "acmetolos.com", "acmetoolss.co"]) ok(`it names both addresses (${d})`, is(d, "sender", "fail", [old(), now({ sender: `Acme <a@${d}>` })]).includes("acmetools.com"), "");
  is("an imitation of another supplier's address", "sender", "fail", [old(), now({ vendor: "Someone New", sender: "<a@acmetoo1s.com>" })]);
  is("an unrelated address", "sender", "pass", [old(), now({ vendor: "Bolt", sender: "<a@bolt.eu>" })]);
  is("short names that differ by a letter", "sender", "pass", [old({ sender: "<a@bolt.eu>" }), now({ vendor: "Volt", sender: "<a@volt.eu>" })]);
  is("a billing service", "sender", "pass", [old(), now({ sender: "Acme <invoice+statements@stripe.com>" })]);
  is("a personal address", "sender", "unclear", [old(), now({ sender: "<acmetools@gmail.com>" })]);
  is("a sole trader who always uses one", "sender", "pass", [old({ sender: "<joe@gmail.com>" }), now({ sender: "<joe@gmail.com>" })]);
  is("forwarded by the user", "sender", "pass", [old(), now({ sender: "Me <my.name+x@gmail.com>" })], "myname@gmail.com");
  is("the same name with another ending, asking for a transfer", "sender", "unclear", [old(), now({ sender: "<a@acmetools.co>" })]);
  is("the same name with billing added", "sender", "unclear", [old({ sender: "<a@acme.co.uk>" }), now({ sender: "<a@acme-billing.com>" })]);
  is("an address used as a name", "sender", "unclear", [now({ sender: "\"accounts@acmetools.com\" <x@evil.com>" })]);
  is("letters from another alphabet", "sender", "unclear", [now({ sender: "<a@xn--acmetols-9jf.com>" })]);
  is("an upload", "sender", "pass", [old(), now({ sender: null })]);
  is("nonsense", "sender", "pass", [now({ sender: "<<>@" })]);
  is("co.uk isn't a domain of its own", "sender", "pass", [old({ sender: "<a@acmetools.co.uk>" }), now({ sender: "<a@other.co.uk>" })]);

  // What the user is asked and told
  const ui = load("src/lib/agent-assist.ts");
  const row = { id: "d", drive_file_id: "f", vendor: "Acme", invoice_number: "1", amount: 120, currency: "GBP", document_date: "2026-12-01", entry_type: "expense", refund: false, filename: "a.pdf", last_seen_at: "2026-12-02" };
  const item = (given = [], result = "fail", doc = row) => ui.buildItems({ documents: [doc], decisions: [{ document_id: "d", lane: "needs_you", created_at: "2026-12-02", evidence: {}, checks: [{ id: "amount", result: "pass", reason: "" }, { id: "payment", result, reason: "The bank details have changed." }] }], exports: [], answers: given.map(([question, answer], i) => ({ document_id: "d", question, answer, about: ui.readingOf(doc), created_at: `2026-12-0${3 + i}` })) })[0];
  let i = item(); ok("a warning is asked about first", i.lane === "needs_you" && i.question === "payment" && i.asking && /have changed.*on a number you already have/.test(ui.questionText(i)), i);
  i = item([], "fail", { ...row, amount: null }); ok("also without an amount", i.question === "payment", i);
  i = item([["correct", "yes"]]); ok("an earlier \"that's right\" doesn't hide it", i.lane === "needs_you" && i.question === "payment" && i.asking, i);
  i = item([["payment", "not_sure"]]); ok("not sure keeps the warning", i.lane === "needs_you" && !i.asking, i);
  i = item([["payment", "genuine"]]); ok("genuine clears it and carries on", i.lane === "ready" && i.question === "correct", i);
  i = item([["payment", "suspicious"]]); ok("suspicious says not to pay", i.lane === "done" && /Don't pay/.test(i.reason) && i.question === null, i);
  i = item([["payment", "suspicious"], ["payment", "undone"]]); ok("and can be undone", i.lane === "needs_you" && i.question === "payment", i);
  i = item([], "unclear"); ok("first details are only a quick look", i.lane === "quick_look" && i.question === "correct" && !i.asking, i);

  // Speed, also with text made to be slow
  const t = Date.now(); for (const s of ["sort code ", "GB33 ", "account no ", "swift ", "1 ", "a@", "new bank ", "12-"]) { const long = s.repeat(20000 / s.length); accountsIn(long); announcesChange(long); }
  guard(Array.from({ length: 5000 }, (_, i) => doc({ fileId: "f" + i, at: T + i, vendor: `Supplier ${i % 700}`, sender: `<a@supplier${i % 700}.com>` })), null);
  ok("quick, whatever the text", Date.now() - t < 5000, Date.now() - t); console.log(`(${Date.now() - t} ms)`);
  console.log(failed ? `${failed} FAILED of ${n}` : `ALL PASSED (${n})`); process.exit(failed ? 1 : 0);
})();

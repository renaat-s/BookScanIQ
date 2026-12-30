// Payment Guard: has a supplier's bank account changed, and is the sender who they seem to be? No network, no database, no AI.
// Full account numbers are never kept: only a keyed fingerprint to compare, and the last four characters to show.

export type GuardResult = "pass" | "unclear" | "fail" | "not_run";
export interface GuardCheck { id: "payment" | "sender"; result: GuardResult; reason: string }
/** `by` says which key made the fingerprint, so a changed key is never mistaken for a changed account. */
export interface SealedAccount { kind: string; print: string; last4: string; by: string }
interface Account { kind: string; number: string }

export interface GuardDocument {
  fileId: string;
  vendor: string | null;
  sender: string | null;
  /** When it reached the user, in milliseconds. Never the date printed on it, which its writer chooses. */
  at: number;
  /** Money the user pays out. Nothing else is compared. */
  purchase: boolean;
  /** The accounts it asks to be paid into. Null when that was never looked at. */
  accounts: SealedAccount[] | null;
  /** The text says the bank details are new. */
  announces?: boolean;
  /** A photo has no text to search for bank details. */
  photo?: boolean;
  kind?: string | null;
  answer?: "genuine" | "suspicious" | null;
}

// How long an IBAN is, by country. Others are found by their checksum alone.
const IBAN_LENGTH: Record<string, number> = { AT: 20, BE: 16, BG: 22, CH: 21, CY: 28, CZ: 24, DE: 22, DK: 18, EE: 20, ES: 24, FI: 18, FR: 27, GB: 22, GR: 27, HR: 21, HU: 28, IE: 22, IS: 26, IT: 27, LI: 21, LT: 20, LU: 20, LV: 21,
  MC: 27, MT: 31, NL: 18, NO: 15, PL: 28, PT: 25, RO: 24, SE: 24, SI: 19, SK: 24, AE: 23, IL: 23, SA: 24, TR: 26 };
/** The standard IBAN checksum, so an ordinary reference is never taken for one. */
function validIban(iban: string): boolean {
  let rest = 0;
  for (const c of iban.slice(4) + iban.slice(0, 4)) for (const d of String(parseInt(c, 36))) rest = (rest * 10 + Number(d)) % 97;
  return rest === 1;
}
const validRouting = (n: string) => [...n].reduce((sum, d, i) => sum + Number(d) * [3, 7, 1][i % 3], 0) % 10 === 0 && !/^0+$/.test(n);

const ACCOUNT_LABEL = "(?:account|acc(?:oun)?t|a\\/c|acc)\\.?\\s*(?:no|num(?:ber)?|#)?";
/** The account number nearest to a bank code: one that is labelled, or else the first bare number after it. */
function accountNear(text: string, at: number, end: number, digits: string, bare: string): string | null {
  const from = Math.max(0, at - 160), near = text.slice(from, end + 160);
  const labelled = [...near.matchAll(new RegExp(`\\b${ACCOUNT_LABEL}[^\\p{L}\\d]{0,12}(${digits})(?![\\d-])`, "giu"))]
    .map((m) => ({ value: m[1], away: Math.abs(from + m.index! - at) })).sort((a, b) => a.away - b.away)[0];
  const found = labelled?.value ?? new RegExp(`(?<![\\d-])(${bare})(?![\\d-])`).exec(text.slice(end, end + 120))?.[1];
  return found ? found.replace(/\D/g, "") : null;
}

/** Every bank account the text asks to be paid into. */
export function accountsIn(raw: string): Account[] {
  const text = raw.normalize("NFKC").replace(/[\u2010-\u2015\u2212]/g, "-"), found = new Map<string, Account>();
  const add = (kind: string, number: string) => { if (!/^(\d)\1*$/.test(number)) found.set(`${kind}${number}`, { kind, number }); };
  for (const m of text.matchAll(/(?<![A-Za-z0-9])([A-Z]{2}\d{2}(?:[ -]?[A-Z0-9]){11,30})/g)) {
    // What follows an IBAN can look like part of it, so the longest piece that adds up is the IBAN.
    const run = m[1].replace(/[ -]/g, "");
    const length = IBAN_LENGTH[run.slice(0, 2)];
    for (let n = Math.min(34, run.length); n >= 15; n--) if ((!length || n === length) && validIban(run.slice(0, n))) {
      // A UK IBAN is the sort code and account number in another form.
      const iban = run.slice(0, n);
      if (iban.startsWith("GB") && n === 22) add("UK", iban.slice(8)); else add("IBAN", iban);
      break;
    }
  }
  // Each bank code: its label, its shape, and what its account numbers look like.
  const codes: [string, RegExp, RegExp, string, string][] = [
    ["UK", /\bsort\s*code\b|\bs\/c\b/gi, /(?<![\d-])\d{2}[ -]?\d{2}[ -]?\d{2}(?![\d-])/, "\\d{4} ?\\d{4}|\\d{7}", "\\d{8}"],
    ["AU", /\bbsb\b/gi, /(?<![\d-])\d{3}[ -]?\d{3}(?![\d-])/, "\\d[\\d ]{4,9}\\d", "\\d{6,9}"],
    ["US", /\b(?:routing|aba|rtn)\b/gi, /(?<![\d-])\d{9}(?![\d-])/, "\\d[\\d ]{3,16}\\d", "\\d{6,17}"],
    ["IN", /\bifsc\b/gi, /(?<![A-Za-z0-9])[A-Z]{4}0[A-Z0-9]{6}(?![A-Za-z0-9])/, "\\d[\\d ]{7,18}\\d", "\\d{9,18}"],
  ];
  for (const [kind, label, shape, digits, bare] of codes) for (const m of text.matchAll(label)) {
    const start = m.index! + m[0].length, code = shape.exec(text.slice(start, start + 80));
    if (!code || (kind === "US" && !validRouting(code[0]))) continue;
    const at = start + code.index, account = accountNear(text, at, at + code[0].length, digits, bare);
    // Seven digits are written with a leading zero elsewhere.
    if (account) add(kind, code[0].replace(/[ -]/g, "") + (kind === "UK" ? account.padStart(8, "0") : account));
  }
  // Elsewhere: an account number beside an international bank code. Skipped when an IBAN already says it.
  if (!found.size) for (const m of text.matchAll(/\b(?:swift|bic)\b/gi)) {
    const start = m.index! + m[0].length, code = /(?<![A-Za-z0-9])[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?(?![A-Za-z0-9])/.exec(text.slice(start, start + 60));
    const account = code && accountNear(text, start + code.index, start + code.index + code[0].length, "\\d[\\d -]{4,20}\\d", "\\d{6,20}");
    if (account) add("SWIFT", code![0].slice(0, 8) + account);
  }
  return [...found.values()].slice(0, 10);
}

const CHANGED = /\b(new|updated|changed?|revised)\b.{0,40}\b(bank(ing)?|remittance|beneficiary)\b.{0,20}\b(details|information|instructions|account)\b|\b(bank(ing)?|remittance|beneficiary) (details|information|instructions|account)\b.{0,30}\b(changed|updated|new)\b/i;
// "We will never tell you by email that our bank details have changed" is a warning, not an announcement.
const WARNING = /\b(never|not|if|unless|beware|fraud\w*|scam\w*|suspicious|always)\b|n['’]t\b/i;
/** Does it say that the bank details are new? */
export const announcesChange = (text: string) => text.normalize("NFKC").replace(/\s+/g, " ").split(/[.!?;]\s/).some((s) => CHANGED.test(s) && !WARNING.test(s));

/** Swaps account numbers for fingerprints that mean nothing without the server's secret, and differ for every user. */
export async function seal(accounts: Account[], secret: string, userId: string): Promise<SealedAccount[]> {
  const bytes = new TextEncoder(), key = await crypto.subtle.importKey("raw", bytes.encode(`payment-guard|${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sign = async (s: string) => [...new Uint8Array(await crypto.subtle.sign("HMAC", key, bytes.encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const by = (await sign("key")).slice(0, 8);
  return await Promise.all(accounts.map(async (a) => ({ kind: a.kind, print: (await sign(`${userId}|${a.kind}|${a.number}`)).slice(0, 32), last4: a.number.slice(-4), by })));
}
const sameAccount = (a: SealedAccount, b: SealedAccount) => a.kind === b.kind && (a.by === b.by ? a.print === b.print : a.last4 === b.last4);

const FORMS = new Set(["the", "ltd", "limited", "inc", "incorporated", "llc", "llp", "plc", "pbc", "corp", "corporation", "co", "company", "gmbh", "ag", "bv", "sa", "sas", "srl", "sarl", "ab", "as", "oy", "pty", "pte", "pvt"]);
export const nameKey = (v: string | null) => {
  const words = String(v ?? "").normalize("NFKC").toLowerCase().replace(/['’.]/g, "").match(/[\p{L}\p{N}]+/gu) ?? [], kept = words.filter((w) => !FORMS.has(w));
  return (kept.length ? kept : words).join(" ");
};
/** Stricter than elsewhere: "British Gas" and "British Telecom" must never share bank details. */
export const sameName = (a: string, b: string) => a === b || [[a, b], [b, a]].some(([short, long]) => short.length >= 5 && long.startsWith(short + " "));

const FREE = new Set(["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "hotmail.co.uk", "live.com", "live.co.uk", "msn.com", "yahoo.com", "yahoo.co.uk", "ymail.com", "aol.com", "icloud.com", "me.com", "mac.com",
  "proton.me", "protonmail.com", "gmx.com", "gmx.net", "gmx.de", "web.de", "mail.com", "zoho.com", "yandex.com", "btinternet.com", "sky.com"]);
const ADDRESS = /[^\s<>"'(),;:@]+@[a-z0-9.-]+\.[a-z0-9-]{2,}/gi;
/** The part of an address its owner had to register: "mail.shop.co.uk" is "shop.co.uk". */
const domainOf = (address: string | null) => {
  const parts = (address?.split("@").pop() ?? "").toLowerCase().replace(/\.+$/, "").split(".").filter(Boolean);
  return parts.slice(parts.length > 2 && parts.at(-1)!.length === 2 && /^(com?|org|net|gov|ac|ltd|plc|me|edu|nhs|sch)$/.test(parts.at(-2)!) ? -3 : -2).join(".");
};
const addressOf = (sender: string | null) => { const s = sender ?? ""; return (s.match(/<([^<>]*@[^<>]*)>\s*$/)?.[1] ?? s.match(ADDRESS)?.at(-1) ?? "").trim().toLowerCase() || null; };
const mailbox = (address: string | null) => {
  const [name = "", host = ""] = (address ?? "").trim().toLowerCase().split("@"), google = /^(gmail|googlemail)\.com$/.test(host), base = name.replace(/\+.*/, "");
  return host ? `${google ? base.replace(/\./g, "") : base}@${google ? "gmail.com" : host}` : "";
};

/** How a name looks at a glance: "rn" passes for "m", and "0" for "o". */
const glance = (s: string) => s.replace(/rn/g, "m").replace(/vv/g, "w").replace(/cl/g, "d").replace(/0/g, "o").replace(/[1i|]/g, "l").replace(/5/g, "s").replace(/-/g, "");
/** One letter added, left out, replaced or swapped with its neighbour. */
function oneSlip(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  if (a.length !== b.length) { const [short, long] = a.length < b.length ? [a, b] : [b, a]; return short.slice(i) === long.slice(i + 1); }
  return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}
const label = (domain: string) => domain.split(".")[0];
/** Made to be mistaken for the other address, rather than simply being another one. */
const imitates = (domain: string, known: string) => {
  const a = label(domain), b = label(known);
  return a !== b && ((b.length >= 4 && glance(a) === glance(b)) || (b.length >= 6 && oneSlip(a, b)));
};
const BILLING = /^(pay(ments?)?|billing|bills?|invoic(e|es|ing)|accounts?|finance|remit(tance)?|secure|support)$/;
/** The same name with another ending, or with a word such as "billing" added. It may well be theirs. */
const resembles = (domain: string, known: string) => {
  const a = label(domain), b = label(known);
  return b.length >= 4 && (a === b || (a.split("-").includes(b) && a.split("-").some((w) => BILLING.test(w))));
};

const accountWords = (a: SealedAccount[]) => a.map((x) => x.last4).slice(0, 3).join(" and ");
interface Known { name: string; accounts: SealedAccount[]; looked: boolean; domains: Set<string> }

/**
 * Goes through everything in the order it arrived. Each document is compared only with earlier ones, and one that
 * raised an alarm teaches nothing until the user says it is genuine.
 */
export function guard(documents: GuardDocument[], ownAddress: string | null): Map<string, GuardCheck[]> {
  const results = new Map<string, GuardCheck[]>(), known: Known[] = [], domains = new Set<string>(), mine = mailbox(ownAddress);
  for (const d of [...documents].sort((a, b) => a.at - b.at || (a.fileId < b.fileId ? -1 : 1))) {
    const name = nameKey(d.vendor), before = name ? known.filter((k) => sameName(k.name, name)) : [];
    const trusted = before.flatMap((k) => k.accounts), theirs = new Set(before.flatMap((k) => [...k.domains]));
    const address = addressOf(d.sender), domain = domainOf(address), own = Boolean(mine && address && mailbox(address) === mine);
    const accounts = d.accounts ?? [], fresh = accounts.filter((a) => !trusted.some((t) => sameAccount(a, t)));
    const strange = Boolean(domain && !own && theirs.size && !theirs.has(domain));

    const sender = ((): [GuardResult, string] => {
      if (!address) return ["pass", "It wasn't sent to you by email."];
      if (own) return ["pass", "You sent this to yourself."];
      if (!d.purchase) return ["pass", "This isn't something you pay."];
      if (theirs.has(domain)) return ["pass", "Earlier documents from this supplier came from the same address."];
      if (!domains.has(domain) && !FREE.has(domain)) {
        const copied = [...domains].find((k) => imitates(domain, k));
        if (copied) return ["fail", `The sender's address, ${domain}, looks like ${copied}, which sent you earlier documents, but it isn't the same.`];
        if (domain.split(".").some((p) => p.startsWith("xn--"))) return ["unclear", `The sender's address, ${domain}, uses letters that can pass for others.`];
      }
      const usual = [...theirs].find((k) => !FREE.has(k));
      if (FREE.has(domain) && usual) return ["unclear", `This came from a personal ${domain} address. Earlier documents came from ${usual}.`];
      if (accounts.length && usual && resembles(domain, usual)) return ["unclear", `This came from ${domain}. Earlier documents came from ${usual}.`];
      // "accounts@shop.com" as a name, in front of a different real address.
      const claimed = (d.sender!.slice(0, d.sender!.lastIndexOf("<")).match(ADDRESS) ?? []).map(domainOf).find((c) => c !== domain);
      if (claimed) return ["unclear", `The sender's name says ${claimed}, but the address is ${domain}.`];
      return ["pass", "Nothing about the sender's address looks wrong."];
    })();

    const payment = ((): [GuardResult, string] => {
      if (!d.purchase) return ["pass", "This isn't something you pay."];
      if (d.photo) {
        return d.kind === "receipt" ? ["pass", "This is a receipt, so it's already paid."] : ["unclear", "Bank details in a photo can't be compared yet."];
      }
      if (!d.accounts) return ["not_run", "Bank details weren't looked for in this document."];
      if (!accounts.length) return ["pass", "It doesn't ask for a bank transfer."];
      if (!name) return ["unclear", "It shows bank details, but no supplier name to compare them with."];
      if (!fresh.length) return ["pass", "The bank details are the same as before."];
      if (trusted.length) {
        return ["fail", `The bank details have changed. This document shows an account ending ${accountWords(fresh)}, and earlier ones ended ${accountWords(trusted)}.${strange && sender[0] === "pass" ? ` It also came from a different address, ${domain}.` : ""}`];
      }
      if (d.announces) return ["fail", `It says the bank details are new, and gives an account ending ${accountWords(fresh)}.`];
      if (before.some((k) => k.looked)) return ["unclear", `This supplier hasn't shown bank details before. The account ends ${accountWords(fresh)}.`];
      return ["unclear", `These are the first bank details I've seen from this supplier. The account ends ${accountWords(fresh)}.`];
    })();

    results.set(d.fileId, [{ id: "payment", result: payment[0], reason: payment[1] }, { id: "sender", result: sender[0], reason: sender[1] }]);
    const alarmed = payment[0] === "fail" || sender[0] === "fail";
    if (!d.purchase || d.answer === "suspicious" || (alarmed && d.answer !== "genuine")) continue;
    if (domain && !own) { if (!FREE.has(domain)) domains.add(domain); }
    if (!name) continue;
    let mineToo = known.find((k) => k.name === name);
    if (!mineToo) known.push(mineToo = { name, accounts: [], looked: false, domains: new Set() });
    mineToo.accounts.push(...fresh);
    mineToo.looked ||= d.accounts !== null;
    if (domain && !own) mineToo.domains.add(domain);
  }
  return results;
}

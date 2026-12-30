/** Runs inside n8n. Turns a date copied from a document into YYYY-MM-DD, or null when it can't be read for certain.
 *  `page` is the whole document and `issuer` the supplier's printed address: they show whether 04/05 is day first or month first. */
function readDate(raw, page, issuer) {
  const NAMES = [
    "january januar janvier enero gennaio janeiro januari styczen stycznia januar", "february februar fevrier febrero febbraio fevereiro februari luty lutego",
    "march marz maerz mars marzo marco maart marzec marca mrt mrz", "april avril abril aprile kwiecien kwietnia", "may mai mayo maggio maio mei maj maja",
    "june juni juin junio giugno junho czerwiec czerwca", "july juli juillet julio luglio julho lipiec lipca", "august aout agosto augustus augusti sierpien sierpnia",
    "september septembre septiembre settembre setembro wrzesien wrzesnia", "october oktober octobre octubre ottobre outubro pazdziernik pazdziernika",
    "november novembre noviembre novembro listopad listopada", "december dezember decembre diciembre dicembre dezembro desember grudzien grudnia",
  ].map((s) => s.split(" "));
  const tidy = (s) => String(s ?? "").normalize("NFKC").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ł/g, "l").normalize("NFC");
  /** "Sept", "déc." and "avril" alike. 0 when it is no month, or could be two ("jui"). */
  const monthOf = (w) => { const hits = w.length < 3 ? [] : NAMES.flatMap((all, i) => (all.some((n) => n.startsWith(w)) ? [i + 1] : [])); return hits.length === 1 ? hits[0] : 0; };
  const iso = (y, m, d) => {
    const year = y.length === 2 ? 2000 + Number(y) : Number(y), t = new Date(Date.UTC(year, m - 1, d));
    return year >= 1990 && year <= 2100 && t.getUTCMonth() === m - 1 && t.getUTCDate() === Number(d) ? t.toISOString().slice(0, 10) : null;
  };
  const NUMBERS = /(?<![\d./-])(\d{1,2})\s?([./-])\s?(\d{1,2})\s?\2\s?(\d{4}|\d{2})(?![\d./-]*\d|\p{L})/gu;
  const monthFirst = () => {
    // Another date in the same document that can only be read one way settles it.
    let day = false, month = false;
    for (const [, a, sep, b] of tidy(page).matchAll(NUMBERS)) { if (sep === ".") continue; if (a > 12 && b <= 12) day = true; if (b > 12 && a <= 12) month = true; }
    if (day !== month) return month;
    return /\b(?:A[KLRZ]|C[AOT]|D[CE]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY])\.?,?\s+\d{5}(?:-\d{4})?\b|\bUSA\b|\bUnited States\b/.test(String(issuer ?? ""));
  };
  const s = tidy(raw).replace(/(?<!\d)\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?\s?(?:[ap]\.?m\b\.?)?/g, " ").replace(/\s+/g, " ").trim(), found = [];
  const take = (m, value) => found.push(/\d/.test(s.slice(0, m.index)) ? null : value);
  for (const m of s.matchAll(/(?<!\d)(\d{4})\s?[年년]\s?(\d{1,2})\s?[月월]\s?(\d{1,2})\s?[日일]/g)) take(m, iso(m[1], m[2], m[3]));
  for (const m of s.matchAll(/(?<![\d./-])(\d{4})\s?([./-])\s?(\d{1,2})\s?\2\s?(\d{1,2})(?!\d|(?!t\b|t\d|t$)\p{L})/gu)) take(m, iso(m[1], m[3], m[4]));
  const words = /(?<!\d)(\d{1,2})(?:st|nd|rd|th|er|o|a|º|ª)?[\s./-]*(?:of |de |den )?(\p{L}{3,})[\s.,/'’-]*(?:de |del )?(\d{4}|\d{2}(?!\s*\p{L}{3}))(?!\d)/gu;
  for (const m of s.matchAll(words)) { const month = monthOf(m[2]); if (month) take(m, iso(m[3], month, m[1])); }
  for (const m of s.matchAll(/(?<!\p{L})(\p{L}{3,})[\s./-]*(\d{1,2})(?:st|nd|rd|th)?(?:[\s.,/'’-]+)(\d{4}|\d{2})(?!\d)/gu)) { const month = monthOf(m[1]); if (month && !found.length) take(m, iso(m[3], month, m[2])); }
  if (!found.length) for (const m of s.matchAll(NUMBERS)) {
    const a = Number(m[1]), b = Number(m[3]);
    // Dates written with dots are always day first.
    const swap = b > 12 || (a <= 12 && m[2] !== "." && monthFirst());
    take(m, swap ? iso(m[4], a, b) : iso(m[4], b, a));
  }
  // Two different dates, such as a period, don't say which one is meant.
  return found.length && found.every((v) => v !== null && v === found[0]) ? found[0] : null;
}
module.exports = { readDate };

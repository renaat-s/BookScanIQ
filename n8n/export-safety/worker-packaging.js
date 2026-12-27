// G20: gives each document its own file back, and keeps one document per purchase when an email carries several.
// Order after G14.7 Merge = PDFs, then images, then emails without an attachment.
const items = $input.all();
const get = (read) => { try { return read(); } catch (e) { return []; } };
const attachments = get(() => $('G8.75 Split Path').all(0)), files = get(() => $('G8.8 Fetch Binary Base64').all()), pages = get(() => $('G14.7 Merge').all());
const fileById = {};
attachments.forEach((a, i) => { fileById[a.json.parentId + '|' + a.json.attachmentId] = files[i]?.json?.data; });
const sources = [...get(() => $('G12. IF: "Is The Document a PDF?"').all(0)), ...get(() => $('G12. IF: "Is The Document a PDF?"').all(1)), ...get(() => $('G14.5 Create HTML Archive').all())];
if (sources.length !== items.length) throw new Error('G20: ' + items.length + ' results for ' + sources.length + ' documents - refusing to guess which file belongs to which');

const words = (x) => (typeof x === 'string' ? x : x && typeof x === 'object' ? Object.values(x).map(words).join('\n') : '');
const plain = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const amount = (s) => {
  let t = String(s ?? '').replace(/[^\d.,]/g, '').replace(/[.,]+$/, '');
  if (!/\d/.test(t)) return null;
  t = /[.,]\d{1,2}$/.test(t) ? t.replace(/[.,](?=.*[.,])/g, '').replace(',', '.') : t.replace(/[.,]/g, '');
  return Number(t) || null;
};
const currency = (s) => (String(s ?? '').toUpperCase().match(/\b[A-Z]{3}\b/) || [])[0] || ({ '£': 'GBP', '€': 'EUR', '$': '$' })[(String(s ?? '').match(/[£€$]/) || [])[0]] || '';
const sameCurrency = (a, b) => !a || !b || a === b || (a === '$' && /D$/.test(b)) || (b === '$' && /D$/.test(a));
/** What a document calls itself: by its file name, else by whichever word its first lines use first. */
const kindOf = (name, text) => {
  const read = (s) => [['credit', /credit.?note|refund/i], ['statement', /statement|remittance/i], ['receipt', /receipt|payment confirmation|proof of payment/i], ['invoice', /invoice|\bbill\b/i]]
    .map(([k, r]) => [k, s.search(r)]).filter((x) => x[1] >= 0).sort((a, b) => a[1] - b[1]).map((x) => x[0]);
  return read(name)[0] || read(text.slice(0, 300))[0] || '';
};

const REFUND = /\brefund(ed)?\b|\bcredit.?note\b|\bchargeback\b/i, NOT_REFUND = /non.?refund|refund (policy|guarantee)|money.?back/i;
const docs = [];
items.forEach((item, i) => {
  if (item.json['Is Financial Document'] === false) return;
  const src = sources[i].json, d = item.json, data = fileById[src.parentId + '|' + src.attachmentId];
  const binary = src.attachmentId && data
    ? { data: { data: data.replace(/-/g, '+').replace(/_/g, '/'), mimeType: src.mimeType || 'application/pdf', fileName: src.fileName || 'Invoice.pdf' } }
    : sources[i].binary;
  const text = src.attachmentId ? words(pages[i]?.json) : '', name = String(src.fileName || '').replace(/_/g, ' '), subject = String(src.subject || '');
  const kind = src.attachmentId ? kindOf(name, text) : '';
  // The attached invoice looks like the original purchase. Only the email, or the credit note itself, says the money came back.
  const refund = (REFUND.test(subject) && !NOT_REFUND.test(subject)) || kind === 'credit';
  docs.push({ i, binary, text, kind, refund, json: { ...d }, mail: src.parentId, position: src.position || 0, attached: !!src.attachmentId,
    number: plain(d['Invoice Number']), total: amount(d['Invoice Sub Total'] || d['Invoice Total']), currency: currency(d['Invoice Total']), vendor: (String(d['Invoice Vendor'] || '').toLowerCase().match(/[a-z0-9]+/) || [''])[0] });
});

/** Does a's text print b's number? The number may be spaced or hyphenated differently, but must stand on its own. */
const mentions = (a, b) => b.number.length > 4 && /\d/.test(b.number) && new RegExp('(?<![a-z0-9])' + b.number.split('').join('[^a-z0-9]{0,2}') + '(?![a-z0-9])', 'i').test(a.text);
const linked = (a, b) => (a.number.length > 2 && a.number === b.number) || mentions(a, b) || mentions(b, a);
const sameMoney = (a, b) => a.total === b.total && sameCurrency(a.currency, b.currency);
const gone = new Set();
/** Drops one document in favour of another, which only takes over details it is missing. Its number never changes: that is how earlier scans know it. */
const cover = (keep, drop) => {
  gone.add(drop);
  for (const k of drop.json['Invoice Date'] && !keep.json['Invoice Date'] && !keep.json.lowDpi ? ['Invoice Date', 'year', 'monthFolder', 'monthNumber', 'monthName'] : []) keep.json[k] = drop.json[k];
  for (const k of ['Invoice Vendor', 'Tax Amount']) if (!keep.json[k] && sameMoney(keep, drop)) keep.json[k] = drop.json[k];
};

const mails = {};
for (const d of docs) if (d.attached) (mails[d.mail] = mails[d.mail] || []).push(d);
for (const group of Object.values(mails)) {
  group.sort((a, b) => a.position - b.position);
  const pairs = (test) => { for (const a of group) for (const b of group) if (a.position < b.position && !gone.has(a) && !gone.has(b)) test(a, b); };
  // A statement lists bills. If it lists one that is attached as well, it is not another bill.
  for (const s of group) if (s.kind === 'statement' && group.some((d) => d !== s && !gone.has(d) && d.kind !== 'statement' && mentions(s, d))) gone.add(s);
  // The same purchase twice: one prints the other's number.
  pairs((a, b) => {
    if (a.refund !== b.refund || !linked(a, b)) return;
    if (sameMoney(a, b)) return cover(a, b);
    if (a.total === null || b.total === null) return a.total === null ? cover(b, a) : cover(a, b);
    // A part payment, or a payment in another currency, is still not a second bill.
    if (a.kind === 'receipt' && b.kind === 'invoice') return cover(b, a);
    if (b.kind === 'receipt' && a.kind === 'invoice') return cover(a, b);
  });
  // No shared number: one receipt can belong to one invoice of the same supplier and amount.
  const taken = new Set();
  pairs((a, b) => {
    const kinds = [a.kind, b.kind].sort().join();
    if (kinds !== 'invoice,receipt' || a.total === null || !sameMoney(a, b) || (a.vendor && b.vendor && a.vendor !== b.vendor) || taken.has(a) || taken.has(b)) return;
    taken.add(a); taken.add(b); cover(a, b);
  });
}
return docs.filter((d) => !gone.has(d)).map((d) => ({ json: { ...d.json, 'Is Refund': d.refund }, binary: d.binary, pairedItem: { item: d.i } }));

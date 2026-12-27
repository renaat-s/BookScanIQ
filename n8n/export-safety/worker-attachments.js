// G8.7: one item for every document attached to an email, in the email's own order. An email without one is read itself.
const DOC = /\.(pdf|png|jpe?g)$/i, FINANCIAL = /invoice|receipt|statement|credit.?note|refund|\bbill\b|remittance|payment/i;
const DECORATION = /logo|icon|banner|signature|spacer|footer|header|avatar|facebook|twitter|linkedin|instagram|youtube|tiktok|whatsapp/i;
const TYPES = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };
const token = $('G6.7 Empty Input Guard').first().json.user_token;
const head = (part, name) => (part.headers || []).find((h) => String(h.name).toLowerCase() === name)?.value || '';
const results = [];

$input.all().forEach((item, i) => {
  const mail = item.json, payload = mail.payload || {}, files = [];
  let text = '', html = '';
  (function walk(part) {
    const name = part.filename || '', type = String(part.mimeType || '').toLowerCase();
    if (part.body?.attachmentId && (DOC.test(name) || Object.values(TYPES).includes(type))) files.push(part);
    // An attached .txt or .html file is not the email's own text.
    if (part.body?.data && !name) {
      const decoded = Buffer.from(part.body.data.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf-8');
      if (type === 'text/plain') text = decoded;
      if (type === 'text/html') html = decoded;
    }
    (part.parts || []).forEach(walk);
  })(payload);

  const isPdf = (p) => /\.pdf$/i.test(p.filename || '') || String(p.mimeType).toLowerCase() === TYPES.pdf;
  const anyPdf = files.some(isPdf);
  // Logos and social icons arrive as attachments too. A photo of a receipt is bigger, or named like one.
  const docs = files.filter((p) => {
    const name = p.filename || '', size = p.body.size || Infinity, cid = head(p, 'content-id').replace(/[<>\s]/g, '');
    if (isPdf(p) || (FINANCIAL.test(name) && !DECORATION.test(name))) return true;
    if (size < 10000 || DECORATION.test(name)) return false;
    return !(cid && html.includes('cid:' + cid) && (anyPdf || size < 60000));
  });

  const common = {
    parentId: mail.id, attachmentId: null, fileName: null, mimeType: null, user_token: token, hasAttachment: false,
    id: mail.id, threadId: mail.threadId,
    subject: head(payload, 'subject') || mail.snippet || 'No Subject', date: head(payload, 'date'), from: head(payload, 'from'), to: head(payload, 'to'),
    html, text, textAsHtml: html || text || mail.snippet || '',
  };
  if (!docs.length) results.push({ json: common, pairedItem: { item: i } });
  docs.forEach((p, position) => {
    const ext = (p.filename || '').match(DOC)?.[1].toLowerCase();
    results.push({
      // The email's text is not needed once a file is read, and would be copied once per file.
      json: { ...common, html: '', text: '', textAsHtml: '', attachmentId: p.body.attachmentId, position, hasAttachment: true,
        fileName: p.filename || (isPdf(p) ? 'Document.pdf' : 'Document.jpg'), mimeType: ext ? TYPES[ext] : p.mimeType },
      pairedItem: { item: i },
    });
  });
});
return results;

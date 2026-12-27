# Export safety

Stops documents being posted twice, guessed at, or failing silently on the way to Xero and QuickBooks.

- `patch.cjs` makes patched copies of "Invoice IQ V4" (round 4) and "InvoiceIQ Approved Export Sweep" (round 3) in `out/`.
  Those copies contain live keys, so git ignores them. Workflow names are unchanged.
- `patch-scan-fixes.cjs` is the second round, applied to copies of what is live after the first. It also changes "Branch G Worker". Results go to `out/scan-fixes/`.
  - Refunds are recognised from the email subject and always held, never posted as income or a second purchase.
  - QuickBooks: no supplier means no bill, no bill means no PDF upload, and the real reason is kept.
  - Receipts whose subject has no money word are found by attachment name or by an amount paid in the email (`email-filter.js`). No email is sent to an AI to decide this.
  - Gmail's Updates tab is included in the search.
- `patch-attachments.cjs` is the third round, applied to copies of what is live after the second. Results go to `out/attachments/`.
  - Every PDF and photo in an email is read, not only the first (`worker-attachments.js`). Logos and small pasted pictures are skipped.
  - An invoice and its receipt count once; so do a part payment and a statement that lists an attached invoice (`worker-packaging.js`). Two invoices with different numbers both count, even for the same amount.
  - The first attachment stays the main one, because earlier scans recorded it under that number.
  - Emails saying a payment went through, without an amount, are kept. QuickBooks files are named after the invoice.
- `patch-uploads.cjs` is the fourth round, for "Invoice IQ V4" only, applied to a copy of what is live after the third. Results go to `out/uploads/`.
  - An upload is answered as soon as the file arrives. The result reaches the app later, through `update-scan-progress` and the `document_uploads` table.
  - Uploaded photos go to OpenAI as pictures instead of through our own reader. PDFs, and photos found in Gmail, are read as before.
  - Uploads get a category from `upload-categories.json`, always keep the shop's name, and have day-first dates.
- `tests/uploads.cjs` runs the whole upload path: both real functions and the patched workflow behind a real n8n webhook.
- `tests/worker.cjs` runs the patched worker in a local n8n on 14 kinds of email. `tests/attachments.cjs` checks the choice of files.
- `tests/email.cjs` checks the email filter, the refund flag and which rows Analytics counts.
- `tests/rules.cjs` checks the amount, currency and reference rules.
- `tests/run.cjs` runs both patched workflows in a local n8n against stand-in services and a throwaway database.

## Installing (each step needs the owner's go-ahead)

Order matters: each step works with the parts not yet installed after it.

1. Migration `20261224120000_accounting_exports.sql`.
2. Edge functions `review-gate`, `sync-ledger-log`, `delete-account`.
3. The app.
4. Check the live workflows still match the saved round 4 / round 3 files, export a backup, then import the two patched copies.
5. Test on the QuickBooks sandbox and a Xero demo company before turning on "Hold new documents for review".

Second round: `review-gate` and `sync-ledger-log`, then the app, then the workflows (Worker, V4, Sweep). Older workflows keep working with the new function.
Export the live workflows again first and patch those copies, so later layout changes are kept.

To go back: import the backups from step 4. The table and functions can stay: the calls the old workflows make are still supported (checked by reading, not by a test).

Third round: workflows only (Worker, V4, Sweep). No app, function or database change.

Fourth round: push (migration, `upload-receipt`, `update-scan-progress`), then the app, then the workflow (V4), so the privacy wording is live before any photo goes to OpenAI. Until the last step, uploads are still filed but the app shows no result.

## Not proven by the local tests

- That QuickBooks honours `requestid` (Xero documents `Idempotency-Key`). If it doesn't, the lookup before posting still applies.
- The live n8n version is newer than the local one used here.
- How the real document reader and AI word things. The invoice/receipt matching was tested on made-up text.
- How quickly and how well OpenAI reads real photos: the test uses a stand-in.

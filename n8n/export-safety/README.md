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
- `patch-agent-record.cjs` is the fifth round (AgentAssist, stage 1), applied to copies of the live Worker and V4. Results go to `out/agent-record/`.
  - The worker also returns each document's text, email id, sender and file name. V4 gets two steps after "A6 Record Documents".
  - Only for accounts whose `agent_settings.mode` is `shadow`, those go to the `agent-record` function. It saves what was read (`documents`) and what the checks say (`agent_decisions`), with short quotes as evidence. The full text is not stored.
  - Nothing is shown, held or approved because of it, and a failure there can't affect a scan.
  - The checks are in `supabase/functions/_shared/agent-checks.ts`. Without a second reading that agrees, nothing is called ready.
- `patch-reader-model.cjs` (sixth round) replaces the AI model that reads documents, because OpenAI shuts down `gpt-4o` on 14 January 2027. Only the model settings change.
- Payment confirmations (rules v3): an email without an amount is matched to the one invoice from the same supplier that arrived within two days, so it is not asked about. Arrival times come from the Gmail message id, which is not a documented use: if that ever changes, nothing is matched and the user is asked as before.
- `patch-reading-fixes.cjs` (seventh round) corrects two habits of that model right after it answers: the word "null" instead of an empty detail, and a receipt number where the receipt also prints its invoice number. Results go to `out/reading-fixes/`.
- `patch-accuracy.cjs` (eighth round) fixes what the accuracy test found: dates in other languages and orders (`read-date.cjs`), the currency of photographed receipts, tax printed at several rates, purchase emails in other languages or with a plainly named PDF, and invoices the owner sent, which become income. That last one compares the supplier with `user_credentials.business_name` (Settings, "Your business"), so **the migration that adds the column must be live before these workflows are installed**. Results go to `out/accuracy-fixes/`; checked by `tests/accuracy-fixes.cjs` and `tests/dates.cjs`.
- `patch-connection-keys.cjs` (ninth round) makes V4 and Sweep read customers' Google, Xero and QuickBooks keys through the database function `open_connection()`. **Order matters: migration `20270101120000`, then the functions (`drive-delete` is deployed by hand), then these two workflows, and only then migration `20270101130000`, which locks the keys.** Anything still reading the table directly would get a locked key after that. Undo: `scripts/backup/unlock-connection-keys.sql`. Results go to `out/connection-keys/`; checked by `supabase/tests/connection-keys.cjs`.
- `tests/reading-fixes.cjs` checks those corrections on many ways of printing the numbers.
- The second reading (rules v4) is in `supabase/functions/_shared/second-reader.ts`: Claude Haiku 5.5 reads each document's text without seeing the first reading, and the checks compare the two. It needs the secret `ANTHROPIC_API_KEY`; without it nothing is sent. Photos (rules v5) are fetched from the user's Drive by `_shared/drive-photos.ts` and sent as pictures; since their text can't be searched, two agreeing readings take that place. The same text or photo is never read twice, and it stops after 35 seconds because the workflow waits 60.
- `tests/second-reader.cjs` checks it with the real Claude SDK against a stand-in. `tests/compare-second-reader.cjs` measures the real Claude on documents with known answers: it costs a few cents and asks for a key. `tests/compare-photos.cjs` does the same for photos, after `python tests/make-photos.py` has drawn made-up ones into `out/photos/`. All three need `npm install --prefix out/sdk @anthropic-ai/sdk@1.25.0` once.
- `tests/compare-models.cjs` compares the old and new model on documents with known answers. It calls the real OpenAI, costs a few cents and asks for a key.
- `tests/checks.cjs` checks each of those checks on made-up documents.
- `tests/uploads.cjs` runs the whole upload path: both real functions and the patched workflow behind a real n8n webhook.
- `tests/worker.cjs` runs the patched worker in a local n8n on 17 kinds of email. `tests/attachments.cjs` checks the choice of files.
- `tests/email.cjs` checks the email filter, the refund flag and which rows Analytics counts.
- `tests/rules.cjs` checks the amount, currency and reference rules.
- `tests/lists.cjs` checks that long lists are read in full, page by page.
- `tests/agent-screen.cjs` checks what AgentAssist shows: lanes, questions, wording and text contrast in both themes.
- `tests/totals.cjs` checks that totals and spending alerts keep each currency on its own.
- `tests/accuracy/` measures how often the whole reading is right, on 203 made-up documents and 190 real receipts (Cruz and Castelli, https://doi.org/10.5281/zenodo.7213544, CC BY 4.0) with known answers. `python make-documents.py` and `python -I import-public.py` prepare them, `node run.cjs --cost` shows the price, `node run.cjs --try` rehearses it, and `node run.cjs` is the paid run. Answers are saved, so `node run.cjs --report` can score a changed step again for nothing. `node accuracy.cjs` tests the scoring. Not covered: scanned PDFs, Payment Guard, duplicates.
- `tests/run.cjs` runs both patched workflows in a local n8n against stand-in services and a throwaway database. Its parts also cover the plan check before exports, the pacing of scheduled scans, and dashboard numbers when Google does not answer. A full run takes several minutes: run it in the background, because cutting it off looks like failures.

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

Fifth round: push (migration, `agent-record`, `update-scan-progress`), then the workflows (Worker, V4), then set `mode` to `shadow` for the test account. `delete-account` needs its own deploy, but the tables empty themselves when an account goes.

Sixth round: workflows only (Worker, V4), before 14 January 2027. Compare the models first.

Seventh round: workflows only (Worker, V4), after the sixth.

## How long n8n keeps documents

n8n saves everything each run read, document contents included. The Privacy Policy promises 3 days, so the start script on the server must keep `-e EXECUTIONS_DATA_MAX_AGE=72`. A fault can only be traced while its run is kept.

## Not proven by the local tests

- That QuickBooks honours `requestid` (Xero documents `Idempotency-Key`). If it doesn't, the lookup before posting still applies.
- The live n8n version is newer than the local one used here.
- How the real document reader and AI word things. The invoice/receipt matching was tested on made-up text.
- How often the AgentAssist checks are right on real documents. That is what recording them is for.
- How quickly and how well OpenAI reads real photos: the test uses a stand-in.

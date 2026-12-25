# Export safety

Stops documents being posted twice, guessed at, or failing silently on the way to Xero and QuickBooks.

- `patch.cjs` makes patched copies of "Invoice IQ V4" (round 4) and "InvoiceIQ Approved Export Sweep" (round 3) in `out/`.
  Those copies contain live keys, so git ignores them. Workflow names are unchanged.
- `patch-scan-fixes.cjs` is the second round, applied to copies of what is live after the first. It also changes "Branch G Worker". Results go to `out/scan-fixes/`.
  - Refunds are recognised from the email subject and always held, never posted as income or a second purchase.
  - QuickBooks: no supplier means no bill, no bill means no PDF upload, and the real reason is kept.
  - Receipts whose subject has no money word are found by attachment name or by an amount paid in the email (`email-filter.js`). No email is sent to an AI to decide this.
  - Gmail's Updates tab is included in the search.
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

## Not proven by the local tests

- That QuickBooks honours `requestid` (Xero documents `Idempotency-Key`). If it doesn't, the lookup before posting still applies.
- The live n8n version is newer than the local one used here.

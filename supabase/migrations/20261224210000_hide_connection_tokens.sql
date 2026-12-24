-- Install AFTER the app and functions that use the *_connected columns are live: older app versions read the tokens directly.
-- Connection tokens never go back to a browser.
REVOKE ALL ON public.user_credentials FROM anon, authenticated;
GRANT SELECT (
  id, user_id, email, created_at, updated_at, folder_mapping, user_spreadsheet_id, root_folder_id, uncat_folder_id,
  xero_expense_account, xero_income_account, quickbooks_expense_account, quickbooks_income_account,
  xero_tenant_id, xero_organization_id, qb_realm_id, last_ledger_sync_at, default_currency, qb_home_currency,
  qb_environment, google_connected, xero_connected, quickbooks_connected
) ON public.user_credentials TO authenticated;
GRANT UPDATE (
  xero_expense_account, xero_income_account, quickbooks_expense_account, quickbooks_income_account
) ON public.user_credentials TO authenticated;

-- Signed-out visitors have no business with any of these tables.
REVOKE ALL ON public.alert_dismissals, public.audit_events, public.feedback, public.invoices,
  public.ledger_entries, public.scan_schedules FROM anon;

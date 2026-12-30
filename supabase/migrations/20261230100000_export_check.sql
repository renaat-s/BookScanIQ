-- Export check: does each entry we sent still stand in Xero or QuickBooks, once, with the same amount?
-- Only reads from those services. Results are written by the server; the user can only say that one is fine.

ALTER TABLE public.accounting_exports
  ADD COLUMN IF NOT EXISTS checked_at timestamptz,
  ADD COLUMN IF NOT EXISTS check_result text CHECK (check_result IN ('ok', 'missing', 'different', 'doubled')),
  -- { total, currency, others: [{ number, date }] }: what was found there
  ADD COLUMN IF NOT EXISTS check_detail jsonb,
  -- What exactly was found, in one line. The user's "that's fine" is about this, so a new difference is shown again.
  ADD COLUMN IF NOT EXISTS check_mark text,
  ADD COLUMN IF NOT EXISTS accepted_mark text CHECK (length(accepted_mark) <= 300);
GRANT UPDATE (accepted_mark) ON public.accounting_exports TO authenticated;

ALTER TABLE public.agent_settings ADD COLUMN IF NOT EXISTS exports_checked_at timestamptz;

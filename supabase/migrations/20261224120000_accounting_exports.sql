-- One row per document per accounting platform: what was sent, under which reference, or why it wasn't.
-- Only the workflow (service role) writes results. The user may only record a decision on their own rows.
CREATE TABLE IF NOT EXISTS public.accounting_exports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('xero', 'quickbooks')),
  drive_file_id text NOT NULL,
  doc_key text NOT NULL,
  export_ref text NOT NULL,
  status text NOT NULL CHECK (status IN ('posting', 'posted', 'failed', 'held')),
  reason text,
  detail text,
  platform_entry_id text,
  vendor text,
  amount numeric,
  currency text,
  entry_type text,
  invoice_number text,
  decision text CHECK (decision IN ('send', 'skip')),
  decision_currency text CHECK (decision_currency ~ '^[A-Z]{3}$'),
  claimed_by text,
  claimed_at timestamptz,
  version integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, platform, drive_file_id),
  UNIQUE (user_id, platform, doc_key)
);

CREATE INDEX IF NOT EXISTS accounting_exports_user_status ON public.accounting_exports (user_id, status);

ALTER TABLE public.accounting_exports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.accounting_exports FROM anon, authenticated;
GRANT SELECT ON public.accounting_exports TO authenticated;
GRANT UPDATE (decision, decision_currency) ON public.accounting_exports TO authenticated;
GRANT ALL ON public.accounting_exports TO service_role;

CREATE POLICY "Users read own accounting exports" ON public.accounting_exports
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "Users decide on own accounting exports" ON public.accounting_exports
  FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE TRIGGER update_accounting_exports_updated_at
  BEFORE UPDATE ON public.accounting_exports
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- The nightly export needs the same facts as the scan to recognise a document it has already sent.
ALTER TABLE public.ledger_entries
  ADD COLUMN IF NOT EXISTS invoice_number text,
  -- True until the next sheet sync has checked: "don't know" is held back, never guessed.
  ADD COLUMN IF NOT EXISTS currency_assumed boolean NOT NULL DEFAULT true;

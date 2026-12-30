-- Missing receipts: spending in Xero or QuickBooks without a file, and regular suppliers whose usual document hasn't come.
-- The server finds them. The user can only say that no receipt is needed, for one entry or for a supplier.

CREATE TABLE IF NOT EXISTS public.missing_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  source text NOT NULL CHECK (source IN ('xero', 'quickbooks', 'supplier')),
  -- What the entry is called there: BankTransactions, Invoices, Purchase or Bill. For a supplier: Regular.
  entry_kind text NOT NULL,
  entry_id text NOT NULL,
  vendor text,
  vendor_key text NOT NULL DEFAULT '',
  amount numeric,
  currency text,
  -- When it was spent, or when the document was expected.
  entry_date date,
  -- BookScanIQ also sent a bill for the same supplier and amount, so the purchase may be counted twice.
  bill_sent boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'attaching', 'attached', 'gone')),
  claimed_at timestamptz,
  attached_name text,
  dismissed text CHECK (dismissed IN ('entry', 'supplier')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, source, entry_kind, entry_id)
);

ALTER TABLE public.missing_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.missing_receipts FROM anon, authenticated;
GRANT SELECT ON public.missing_receipts TO authenticated;
GRANT UPDATE (dismissed) ON public.missing_receipts TO authenticated;
GRANT ALL ON public.missing_receipts TO service_role;

CREATE POLICY "Users read own missing receipts" ON public.missing_receipts
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "Users dismiss own missing receipts" ON public.missing_receipts
  FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE TRIGGER update_missing_receipts_updated_at
  BEFORE UPDATE ON public.missing_receipts
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.agent_settings ADD COLUMN IF NOT EXISTS receipts_checked_at timestamptz;

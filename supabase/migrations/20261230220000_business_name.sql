-- The user's own business name, as printed on the invoices they send. An invoice it issued is income, not an expense.
ALTER TABLE public.user_credentials ADD COLUMN IF NOT EXISTS business_name text CHECK (char_length(business_name) <= 100);
GRANT SELECT (business_name), UPDATE (business_name) ON public.user_credentials TO authenticated;

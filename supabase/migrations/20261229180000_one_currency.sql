-- Every total in one currency, if the user wants that. Null keeps currencies apart.
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS convert_to text CHECK (convert_to ~ '^[A-Z]{3}$');

-- The rate each entry is shown at. Its own amount and currency stay as they are.
ALTER TABLE public.ledger_entries
  ADD COLUMN IF NOT EXISTS display_from text,
  ADD COLUMN IF NOT EXISTS display_to text,
  ADD COLUMN IF NOT EXISTS display_rate numeric CHECK (display_rate > 0),
  ADD COLUMN IF NOT EXISTS display_rate_date date;

-- Documents read before these signs were known.
UPDATE public.documents d SET currency = s.code
FROM public.invoices i, (VALUES ('₩','KRW'),('￦','KRW'),('₺','TRY'),('₫','VND'),('₪','ILS'),('₦','NGN'),('฿','THB'),('₱','PHP'),('₵','GHS'),('₴','UAH'),('₸','KZT'),('₾','GEL'),('₲','PYG'),('₡','CRC'),('₭','LAK'),('₮','MNT'),('৳','BDT'),('₽','RUB'),('₼','AZN'),('֏','AMD'),('៛','KHR'),('zł','PLN'),('Kč','CZK')) AS s(sign, code)
WHERE d.currency IS NULL AND i.user_id = d.user_id AND i.file_id = d.drive_file_id AND position(s.sign IN i.invoice_total) > 0;

-- Undoes supabase/migrations/20270101130000_lock_connection_keys.sql: stores the keys as they were before.
-- The functions and workflows read both kinds, so nothing else has to change. Run as postgres, all at once.
BEGIN;
LOCK TABLE public.user_credentials IN SHARE ROW EXCLUSIVE MODE;
DROP TRIGGER IF EXISTS lock_connection_keys ON public.user_credentials;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.user_credentials c, public.open_connection(c.user_id) o
    WHERE (c.google_refresh_token IS NOT NULL AND o.google_refresh_token IS NULL) OR (c.xero_refresh_token IS NOT NULL AND o.xero_refresh_token IS NULL)
      OR (c.quickbooks_refresh_token IS NOT NULL AND o.quickbooks_refresh_token IS NULL)) THEN
    RAISE EXCEPTION 'A key cannot be opened, so nothing was changed';
  END IF;
END $$;
UPDATE public.user_credentials c SET google_refresh_token = public.open_connection_key(c.user_id, 'google', c.google_refresh_token),
  xero_refresh_token = public.open_connection_key(c.user_id, 'xero', c.xero_refresh_token),
  quickbooks_refresh_token = public.open_connection_key(c.user_id, 'quickbooks', c.quickbooks_refresh_token);
COMMIT;

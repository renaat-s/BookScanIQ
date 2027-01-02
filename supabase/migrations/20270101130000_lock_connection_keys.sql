-- Customers' Google, Xero and QuickBooks keys, step 2 of 2: locking them.
-- Install only when every server function and workflow reads them through open_connection().
-- To undo: scripts/backup/unlock-connection-keys.sql

CREATE OR REPLACE FUNCTION public.lock_connection_key(owner uuid, provider text, value text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  secret text;
BEGIN
  IF coalesce(value, '') = '' THEN RETURN value; END IF;
  -- Only a key that really opens for this account counts as locked already. Text that just looks locked is locked again.
  IF value LIKE 'enc:v1:%' AND public.open_connection_key(owner, provider, value) IS NOT NULL THEN RETURN value; END IF;
  SELECT decrypted_secret INTO secret FROM vault.decrypted_secrets WHERE name = 'connection_key';
  IF coalesce(secret, '') = '' THEN RAISE EXCEPTION 'The connection key is missing from the vault'; END IF;
  RETURN 'enc:v1:' || translate(encode(extensions.pgp_sym_encrypt(owner || ':' || provider || ':' || value, secret, 'cipher-algo=aes256'), 'base64'), E'\n', '');
END $$;

/* Whoever saves a key (the app, the server functions or the workflows), it is locked before it is stored. */
CREATE OR REPLACE FUNCTION public.lock_connection_keys()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  NEW.google_refresh_token := public.lock_connection_key(NEW.user_id, 'google', NEW.google_refresh_token);
  NEW.xero_refresh_token := public.lock_connection_key(NEW.user_id, 'xero', NEW.xero_refresh_token);
  NEW.quickbooks_refresh_token := public.lock_connection_key(NEW.user_id, 'quickbooks', NEW.quickbooks_refresh_token);
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.lock_connection_key(uuid, text, text), public.lock_connection_keys() FROM PUBLIC, anon, authenticated, service_role;

-- Locks the keys already stored, then opens each one again. If any differs, all of this is undone.
-- One block, because Supabase adds no BEGIN and COMMIT around a migration, and LOCK TABLE is refused without them.
DO $$
DECLARE
  r record;
BEGIN
  -- No key may be renewed between being read and being locked.
  LOCK TABLE public.user_credentials IN SHARE ROW EXCLUSIVE MODE;
  DROP TRIGGER IF EXISTS lock_connection_keys ON public.user_credentials;
  CREATE TRIGGER lock_connection_keys
    BEFORE INSERT OR UPDATE OF google_refresh_token, xero_refresh_token, quickbooks_refresh_token ON public.user_credentials
    FOR EACH ROW EXECUTE FUNCTION public.lock_connection_keys();
  FOR r IN SELECT user_id, google_refresh_token AS g, xero_refresh_token AS x, quickbooks_refresh_token AS q FROM public.user_credentials LOOP
    UPDATE public.user_credentials SET google_refresh_token = r.g, xero_refresh_token = r.x, quickbooks_refresh_token = r.q WHERE user_id = r.user_id;
    IF NOT EXISTS (SELECT 1 FROM public.open_connection(r.user_id) o WHERE o.google_refresh_token IS NOT DISTINCT FROM public.open_connection_key(r.user_id, 'google', r.g)
      AND o.xero_refresh_token IS NOT DISTINCT FROM public.open_connection_key(r.user_id, 'xero', r.x)
      AND o.quickbooks_refresh_token IS NOT DISTINCT FROM public.open_connection_key(r.user_id, 'quickbooks', r.q)) THEN
      RAISE EXCEPTION 'A key did not open again, so nothing was locked';
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.user_credentials c, unnest(ARRAY[c.google_refresh_token, c.xero_refresh_token, c.quickbooks_refresh_token]) k WHERE k <> '' AND k NOT LIKE 'enc:v1:%') THEN
    RAISE EXCEPTION 'A key is still unlocked, so nothing was locked';
  END IF;
END $$;

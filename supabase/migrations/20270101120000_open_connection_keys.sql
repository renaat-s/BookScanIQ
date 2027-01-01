-- Customers' Google, Xero and QuickBooks keys, step 1 of 2: opening them. Nothing is locked yet, and keys that
-- aren't locked pass through unchanged, so this is safe to install before the functions and workflows that use it.

-- The key that locks the others lives in Supabase Vault, outside this table. It is made here and never shown.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'connection_key') THEN
    PERFORM vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'connection_key',
      'Opens the Google, Xero and QuickBooks keys in user_credentials. Deleting it disconnects every customer.');
  END IF;
END $$;

/* A locked key also holds whose it is and what it is for, so one copied into another row or column won't open.
   Null means it can't be opened, which the app treats as not connected. */
CREATE OR REPLACE FUNCTION public.open_connection_key(owner uuid, provider text, value text)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  label text := owner || ':' || provider || ':';
  opened text;
BEGIN
  IF value IS NULL OR value NOT LIKE 'enc:v1:%' THEN RETURN value; END IF;
  SELECT extensions.pgp_sym_decrypt(decode(substr(value, 8), 'base64'), decrypted_secret) INTO opened
    FROM vault.decrypted_secrets WHERE name = 'connection_key';
  IF left(opened, length(label)) = label THEN RETURN substr(opened, length(label) + 1); END IF;
  RAISE WARNING 'A % key could not be opened', provider;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'A % key could not be opened', provider;
  RETURN NULL;
END $$;

/* One account's row with its keys opened. Only for the server functions and the workflows. */
CREATE OR REPLACE FUNCTION public.open_connection(owner uuid)
RETURNS SETOF public.user_credentials LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  r public.user_credentials;
BEGIN
  SELECT * INTO r FROM public.user_credentials c WHERE c.user_id = owner;
  IF NOT FOUND THEN RETURN; END IF;
  r.google_refresh_token := public.open_connection_key(owner, 'google', r.google_refresh_token);
  r.xero_refresh_token := public.open_connection_key(owner, 'xero', r.xero_refresh_token);
  r.quickbooks_refresh_token := public.open_connection_key(owner, 'quickbooks', r.quickbooks_refresh_token);
  RETURN NEXT r;
END $$;

REVOKE ALL ON FUNCTION public.open_connection_key(uuid, text, text), public.open_connection(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.open_connection(uuid) TO service_role;

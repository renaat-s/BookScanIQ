-- Adds only. Safe to install before the new functions and app.

-- The app only learns whether a connection exists, not the token behind it.
ALTER TABLE public.user_credentials
  ADD COLUMN IF NOT EXISTS google_connected boolean GENERATED ALWAYS AS (google_refresh_token IS NOT NULL) STORED,
  ADD COLUMN IF NOT EXISTS xero_connected boolean GENERATED ALWAYS AS (xero_refresh_token IS NOT NULL AND xero_tenant_id IS NOT NULL) STORED,
  ADD COLUMN IF NOT EXISTS quickbooks_connected boolean GENERATED ALWAYS AS (quickbooks_refresh_token IS NOT NULL AND qb_realm_id IS NOT NULL) STORED;

-- The browser saves and clears connections through these, so it never needs access to the token columns.
-- Both only ever touch the caller's own row. Xero and QuickBooks are connected on the server, which checks the plan.
CREATE OR REPLACE FUNCTION public.save_google_connection(token text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR coalesce(token, '') = '' THEN RAISE EXCEPTION 'Not allowed'; END IF;
  INSERT INTO public.user_credentials (user_id, google_refresh_token) VALUES (auth.uid(), token)
    ON CONFLICT (user_id) DO UPDATE SET google_refresh_token = EXCLUDED.google_refresh_token;
END $$;
CREATE OR REPLACE FUNCTION public.disconnect_provider(provider text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF provider = 'google' THEN
    UPDATE public.user_credentials SET google_refresh_token = NULL WHERE user_id = auth.uid();
  ELSIF provider = 'xero' THEN
    UPDATE public.user_credentials
      SET xero_refresh_token = NULL, xero_tenant_id = NULL, xero_organization_id = NULL WHERE user_id = auth.uid();
  ELSIF provider = 'quickbooks' THEN
    UPDATE public.user_credentials
      SET quickbooks_refresh_token = NULL, qb_realm_id = NULL WHERE user_id = auth.uid();
  ELSE
    RAISE EXCEPTION 'Unknown provider';
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.save_google_connection(text), public.disconnect_provider(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_google_connection(text), public.disconnect_provider(text) TO authenticated;

-- Age and terms confirmation, stamped by the server clock.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS terms_accepted_at timestamptz,
  ADD COLUMN IF NOT EXISTS terms_version text;
CREATE OR REPLACE FUNCTION public.accept_terms(version text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE public.profiles SET terms_accepted_at = now(), terms_version = left(version, 20) WHERE user_id = auth.uid();
$$;
REVOKE ALL ON FUNCTION public.accept_terms(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_terms(text) TO authenticated;

-- Counts assistant messages so one account can't run up the AI bill. Server only.
CREATE TABLE IF NOT EXISTS public.assistant_usage (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assistant_usage_user_time ON public.assistant_usage (user_id, created_at);
ALTER TABLE public.assistant_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.assistant_usage FROM anon, authenticated;
GRANT ALL ON public.assistant_usage TO service_role;

-- The scheduled-scan key moves from the job's plain text into Supabase Vault (encrypted). The key itself is unchanged.
DO $$
DECLARE cmd text; key text; job bigint;
BEGIN
  IF to_regclass('cron.job') IS NULL OR to_regclass('vault.secrets') IS NULL THEN RETURN; END IF;
  SELECT jobid, command INTO job, cmd FROM cron.job WHERE jobname = 'run-scheduled-scans';
  key := substring(cmd FROM '"x-cron-secret": *"([^"]+)"');
  IF key IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'cron_secret') THEN
    PERFORM vault.create_secret(key, 'cron_secret');
  END IF;
  cmd := regexp_replace(cmd, '''[^'']*"x-cron-secret"[^'']*''::jsonb',
    'jsonb_build_object(''Content-Type'', ''application/json'', ''x-cron-secret'', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = ''cron_secret''))');
  IF position(key IN cmd) > 0 THEN RAISE EXCEPTION 'cron key still in the job text'; END IF;
  PERFORM cron.alter_job(job, command := cmd);
END $$;

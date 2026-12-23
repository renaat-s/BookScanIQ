-- Limits how many support messages one address can send per hour.
-- Only the contact-support function (service role) touches it: RLS on, no policies.
CREATE TABLE IF NOT EXISTS public.support_rate_limits (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ip_address text NOT NULL,
  submitted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS support_rate_limits_ip_time ON public.support_rate_limits (ip_address, submitted_at);
ALTER TABLE public.support_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.support_rate_limits FROM anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.support_rate_limits TO service_role;

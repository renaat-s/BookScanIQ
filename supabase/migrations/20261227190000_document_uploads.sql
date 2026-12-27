-- One row per uploaded file, so the app can say "received" at once and show what was read when it is ready.
-- Only our own server functions write here; the user can read their own rows.
CREATE TABLE IF NOT EXISTS public.document_uploads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- Fingerprint of the file the user picked, to recognise the same file again.
  file_hash text NOT NULL CHECK (file_hash ~ '^[0-9a-f]{64}$'),
  filename text NOT NULL,
  status text NOT NULL DEFAULT 'reading' CHECK (status IN ('reading', 'done', 'unread', 'failed')),
  already_filed boolean NOT NULL DEFAULT false,
  vendor text,
  total text,
  invoice_date text,
  category text,
  web_view_link text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

CREATE INDEX IF NOT EXISTS document_uploads_user_file ON public.document_uploads (user_id, file_hash, created_at DESC);

ALTER TABLE public.document_uploads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.document_uploads FROM anon, authenticated;
GRANT SELECT ON public.document_uploads TO authenticated;
GRANT ALL ON public.document_uploads TO service_role;

CREATE POLICY "Users read own uploads" ON public.document_uploads
  FOR SELECT TO authenticated USING (auth.uid() = user_id);

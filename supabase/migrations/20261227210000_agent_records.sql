-- AgentAssist, stage 1: what was read from each document, where it was found, and what the checks said.
-- Nothing here changes how documents are filed, reviewed or exported. Off for everyone unless a row in agent_settings says otherwise.

-- 'shadow' = checks are recorded but not shown or acted on.
CREATE TABLE IF NOT EXISTS public.agent_settings (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  mode text NOT NULL DEFAULT 'off' CHECK (mode IN ('off', 'shadow')),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- One row per file in the user's Drive. The Drive id stays the same when a sheet row is edited or a scan is repeated.
CREATE TABLE IF NOT EXISTS public.documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  drive_file_id text NOT NULL,
  source text NOT NULL CHECK (source IN ('email', 'upload')),
  gmail_message_id text,
  sender text,
  filename text,
  kind text,
  vendor text,
  invoice_number text,
  amount numeric,
  currency text,
  tax_amount numeric,
  document_date date,
  entry_type text CHECK (entry_type IN ('income', 'expense')),
  category text,
  refund boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, drive_file_id),
  UNIQUE (id, user_id)
);

-- Append-only: a new row when the result changes, never an edit. Not even the server may change one.
CREATE TABLE IF NOT EXISTS public.agent_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  document_id uuid NOT NULL,
  mode text NOT NULL,
  rules_version integer NOT NULL,
  lane text NOT NULL CHECK (lane IN ('ready', 'quick_look', 'needs_you')),
  -- [{ id, result: pass|unclear|fail|not_run, reason }]
  checks jsonb NOT NULL,
  -- { field: { value, quote } }: a short quote from the document, never the whole text
  evidence jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (document_id, user_id) REFERENCES public.documents (id, user_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS agent_decisions_document ON public.agent_decisions (document_id, created_at DESC);
CREATE INDEX IF NOT EXISTS agent_decisions_user ON public.agent_decisions (user_id, created_at DESC);

ALTER TABLE public.agent_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_decisions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agent_settings, public.documents, public.agent_decisions FROM anon, authenticated, service_role;
GRANT SELECT ON public.agent_settings, public.documents, public.agent_decisions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.agent_settings, public.documents TO service_role;
GRANT SELECT, INSERT, DELETE ON public.agent_decisions TO service_role;

CREATE POLICY "Users read own agent settings" ON public.agent_settings FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "Users read own documents" ON public.documents FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "Users read own agent decisions" ON public.agent_decisions FOR SELECT TO authenticated USING (auth.uid() = user_id);

-- AgentAssist, stage 2: the user's own on/off switch, and their answers to its questions.
-- Only accounts that already have a row in agent_settings can see or use AgentAssist. Nobody can add their own row.

-- 'on' = checks are recorded and shown. 'shadow' = recorded but not shown.
ALTER TABLE public.agent_settings DROP CONSTRAINT IF EXISTS agent_settings_mode_check;
ALTER TABLE public.agent_settings ADD CONSTRAINT agent_settings_mode_check CHECK (mode IN ('off', 'shadow', 'on'));

GRANT UPDATE (mode) ON public.agent_settings TO authenticated;
CREATE POLICY "Users switch own agent" ON public.agent_settings FOR UPDATE TO authenticated
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id AND mode IN ('off', 'on'));
CREATE TRIGGER update_agent_settings_updated_at BEFORE UPDATE ON public.agent_settings
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Append-only: a changed answer is a new row and the latest one counts. An answer never files, approves or exports anything by itself.
CREATE TABLE IF NOT EXISTS public.agent_answers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  document_id uuid NOT NULL,
  question text NOT NULL CHECK (question IN ('currency', 'duplicate', 'correct', 'unreadable')),
  -- What they chose; 'undone' takes the previous answer back
  answer text NOT NULL CHECK (length(answer) BETWEEN 1 AND 40),
  -- What had been read when they answered, so a different reading is asked about again
  about text NOT NULL CHECK (length(about) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (document_id, user_id) REFERENCES public.documents (id, user_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS agent_answers_user ON public.agent_answers (user_id, created_at DESC);

ALTER TABLE public.agent_answers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agent_answers FROM anon, authenticated, service_role;
GRANT SELECT ON public.agent_answers TO authenticated;
GRANT INSERT (document_id, question, answer, about) ON public.agent_answers TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.agent_answers TO service_role;
CREATE POLICY "Users read own agent answers" ON public.agent_answers FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "Users answer about own documents" ON public.agent_answers FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);

-- Payment Guard: notices when a supplier's bank account changes.

-- [{ kind, print, last4, by }]: a keyed fingerprint and the last four characters, never the account number itself.
-- Null when bank details were never looked for: photos, and documents recorded before this.
ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS bank_accounts jsonb;
ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS announces_new_bank boolean NOT NULL DEFAULT false;

-- The user can say that new bank details, or a strange sender, are genuine or not.
ALTER TABLE public.agent_answers DROP CONSTRAINT IF EXISTS agent_answers_question_check;
ALTER TABLE public.agent_answers ADD CONSTRAINT agent_answers_question_check CHECK (question IN ('currency', 'duplicate', 'correct', 'unreadable', 'payment'));

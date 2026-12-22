-- 970 is "Owner Funds Introduced" (equity) in Xero's standard chart, so new users' bills were
-- coded to the wrong place. 429 is General Expenses. Existing users keep whatever they have.
ALTER TABLE public.user_credentials ALTER COLUMN xero_expense_account SET DEFAULT '429';

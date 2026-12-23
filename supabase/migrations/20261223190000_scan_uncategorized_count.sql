-- How many of a scan's documents were set aside as Uncategorized, so the app can show the same numbers as the workflow.
ALTER TABLE public.scan_jobs ADD COLUMN IF NOT EXISTS uncategorized_found integer;

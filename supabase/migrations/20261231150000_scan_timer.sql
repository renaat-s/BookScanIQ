-- Scheduled scans now start only when there is room, so the timer looks more often for any still waiting.
DO $$
DECLARE job bigint;
BEGIN
  IF to_regclass('cron.job') IS NULL THEN RETURN; END IF;
  SELECT jobid INTO job FROM cron.job WHERE jobname = 'run-scheduled-scans';
  IF job IS NOT NULL THEN PERFORM cron.alter_job(job, schedule := '*/2 * * * *'); END IF;
END $$;

-- Cron receipts: the sweep in start_cron_execution must not scan the whole job history.
--
-- Prod 2026-11-17..12-13: 68 of 45 237 cron_executions rows never got a finish and were stamped
-- execution_expired by a later start (whatsapp-inbox 42, booking-notifications 9, close-shifts 6 in
-- the last 14 days; none in 14 days for the daily jobs). Every orphan row was inserted 4-9 s after
-- its pg_cron tick (healthy rows: 1-3 s), and pg_stat_statements showed start_cron_execution at
-- 163 ms mean / 4.6 s max against finish_cron_execution at 2.5 ms. The cause is the abandoned-run
-- sweep "where job=p_job and outcome='running' and started_at<clock_timestamp()-15 min": with only
-- cron_executions_job_started(job, started_at desc) it walks every row of the job (18 778 rows,
-- 3 518 buffers, 134 ms for whatsapp-inbox) on each call, and grows to the 30-day retention.
-- When a call passed the 3 s client deadline the web handler skipped the job, but the insert still
-- committed, leaving a «running» row for the next start to expire.
--
-- A partial index on the running rows (normally 0-2 rows) makes that sweep constant time; the
-- planner uses it for the existing statement, so start_cron_execution itself is unchanged. The web
-- side (cronExecutionTracking.ts) now retries a timed-out start with the same id and closes an
-- unconfirmed start as failed (tracking_start_unconfirmed) instead of leaving it to expire.
--
-- Rollback: drop index if exists public.cron_executions_running;
begin;
create index if not exists cron_executions_running
    on public.cron_executions(job, started_at) where outcome = 'running';
commit;

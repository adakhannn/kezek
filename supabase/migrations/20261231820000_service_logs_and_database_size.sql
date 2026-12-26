-- The database keeps a week of the job log, gets back the room two service logs had taken, and can say how big it is.
--
-- A free Supabase project has 500 MB; above it the project is first warned and then stops answering (docs/OPERATIONS.md, «Нормы внешних сервисов»). On 26 December
-- 2026 the live database took 406 MB, and 338 MB of them were not our data:
--   cron.job_run_details  235 MB: pg_cron writes a row for every run of every job and never deletes one (1.47 million rows since August 2025);
--   net._http_response    103 MB for six rows: pg_net deletes its old answers, but their room was never used again.
-- Autovacuum has never come to either table: both extensions write from their own processes, and the statistics it looks at do not see those writes.
--
-- 1. kezek_job_log_cleanup keeps the runs of the last 7 days, kezek_service_log_vacuum lets both tables use their free pages again. VACUUM cannot run inside a
--    transaction, so it is a job of its own with a single statement.
-- 2. The old rows go here, at once. DELETE would only mark them, so the kept rows are put aside, the table is emptied and filled again: the disk is free right away.
-- 3. public.database_size_health() is read by the daily health check (lib/databaseSizeHealth.ts), which warns at 80 % of the plan.
--
-- ORDER: before the site release that reads database_size_health().
-- Rollback: select cron.unschedule('kezek_job_log_cleanup'); select cron.unschedule('kezek_service_log_vacuum'); drop function public.database_size_health();
--   after rolling the site back. The deleted rows of the logs do not come back; nothing reads them.
-- Checked by scripts/sql/probe-service-logs.sql.
begin;

create or replace function public.database_size_health()
returns jsonb
language sql
stable
set search_path = pg_catalog
as $$
    select jsonb_build_object(
        'bytes', pg_database_size(current_database()),
        'largest', (
            select jsonb_agg(jsonb_build_object('table', t.name, 'bytes', t.bytes) order by t.bytes desc, t.name)
              from (select n.nspname || '.' || c.relname as name, pg_total_relation_size(c.oid) as bytes
                      from pg_class c
                      join pg_namespace n on n.oid = c.relnamespace
                     where c.relkind in ('r', 'm')
                     order by 2 desc, 1
                     limit 5) t));
$$;

comment on function public.database_size_health() is
    'Bytes the whole database takes and its five largest tables, with their indexes. For the daily health check.';

revoke all on function public.database_size_health() from public, anon, authenticated;
grant execute on function public.database_size_health() to service_role;

-- A database without the extensions (the isolated suites) has nothing to clean.
do $$
begin
    if to_regclass('cron.job_run_details') is null or to_regclass('net._http_response') is null then
        return;
    end if;

    perform cron.schedule('kezek_job_log_cleanup', '41 21 * * *',
        $job$delete from cron.job_run_details where runid < (select min(runid) from cron.job_run_details where start_time >= now() - interval '7 days')$job$);
    perform cron.schedule('kezek_service_log_vacuum', '46 21 * * *',
        $job$vacuum cron.job_run_details, net._http_response$job$);

    set local lock_timeout = '10s';
    -- The scheduler writes a row at the start and at the end of every run: it waits these seconds, so no run is lost between the copy and the return.
    lock table cron.job_run_details in access exclusive mode;
    create temporary table kept_job_runs on commit drop as
        select * from cron.job_run_details where start_time >= now() - interval '7 days' or start_time is null;
    truncate cron.job_run_details;
    insert into cron.job_run_details select * from kept_job_runs;

    -- The answers of the last six hours, read only by a person who looks for a failed call. When the worker holds the table, the nightly vacuum does the same in two nights.
    begin
        truncate net._http_response;
    exception when lock_not_available then
        raise notice 'net._http_response is busy: the nightly vacuum will give its room back';
    end;
end;
$$;

commit;

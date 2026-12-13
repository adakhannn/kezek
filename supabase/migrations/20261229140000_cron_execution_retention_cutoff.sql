-- Cron receipts: let the 30-day retention delete in start_cron_execution use its index.
--
-- Prod EXPLAIN ANALYZE 2026-12-13: after 20261229120000 the abandoned-run sweep is 1.5 ms, but the
-- retention subquery "select id ... where started_at < clock_timestamp() - interval '30 days'
-- order by started_at limit 200" walks the whole cron_executions_retention index with a Filter
-- (46 377 rows removed, 7 570 buffers, 20 ms warm; it grows with the table and is slow on a cold
-- cache). clock_timestamp() is volatile, so the planner cannot use the comparison as an Index Cond.
--
-- The function now reads the clock once into a plpgsql variable and compares started_at with
-- v_now - interval: a parameter, so both the retention scan and the 15-minute sweep get an
-- Index Cond on started_at. Everything else (validation, error codes, completed_at stamp, insert,
-- conflict check, SECURITY DEFINER, search_path, owner, grants) is unchanged from
-- 20261110113500_cron_execution_tracking.sql. Only the cut-off instant moves by microseconds.
--
-- Rollback: re-run the start_cron_execution definition from 20261110113500_cron_execution_tracking.sql
-- as "create or replace function" (same signature, so grants are kept), i.e.
--   update ... where ... started_at<clock_timestamp()-interval '15 minutes';
--   delete ... where started_at<clock_timestamp()-interval '30 days' ...
begin;
create or replace function public.start_cron_execution(p_id uuid,p_job text)
returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare
    v_job text;
    -- One reading of the clock: a variable (not the volatile call) lets the planner use it as an index bound.
    v_now timestamptz := clock_timestamp();
begin
    if p_id is null or p_job is null or p_job !~ '^[a-z][a-z0-9-]{0,63}$' then
        raise exception using errcode='22023',message='CRON_EXECUTION_INVALID';
    end if;
    -- A terminated worker cannot leave a perpetual running badge after recovery.
    update public.cron_executions set outcome='failed',completed_at=clock_timestamp(),error_code='execution_expired'
    where job=p_job and outcome='running' and started_at<v_now-interval '15 minutes';
    delete from public.cron_executions where id in (
        select id from public.cron_executions where started_at<v_now-interval '30 days'
        order by started_at limit 200
    );
    insert into public.cron_executions(id,job) values(p_id,p_job) on conflict(id) do nothing;
    select job into strict v_job from public.cron_executions where id=p_id;
    if v_job<>p_job then raise exception using errcode='22023',message='CRON_EXECUTION_CONFLICT'; end if;
    return p_id;
end $$;
revoke all on function public.start_cron_execution(uuid,text) from public,anon,authenticated;
grant execute on function public.start_cron_execution(uuid,text) to service_role;
commit;

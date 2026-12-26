-- The two service logs do not grow without end, and the database can say how big it is (20261231820000). Rolls back.
begin;
do $$
declare
    v_cleanup text;
    v_vacuum text;
    v_before bigint;
    v_size jsonb;
begin
    -- Both jobs are on, every night, under the role that owns the rows of the log.
    select command into v_cleanup from cron.job where jobname = 'kezek_job_log_cleanup' and active and schedule = '41 21 * * *' and username = 'postgres';
    select command into v_vacuum from cron.job where jobname = 'kezek_service_log_vacuum' and active and schedule = '46 21 * * *' and username = 'postgres';
    if v_cleanup is null or v_vacuum is null then
        raise exception 'the nightly clean-up of the service logs is not scheduled';
    end if;

    -- Ids below every real run: two runs older than a week, one that never got its times, then a run of six days ago.
    select count(*) into v_before from cron.job_run_details;
    insert into cron.job_run_details (jobid, runid, database, username, command, status, start_time, end_time) values
        (1, -100, 'postgres', 'postgres', 'select 1', 'succeeded', now() - interval '30 days', now() - interval '30 days'),
        (1, -99, 'postgres', 'postgres', 'select 1', 'failed', null, null),
        (1, -98, 'postgres', 'postgres', 'select 1', 'succeeded', now() - interval '8 days', now() - interval '8 days'),
        (1, -97, 'postgres', 'postgres', 'select 1', 'succeeded', now() - interval '6 days', now() - interval '6 days');
    execute v_cleanup;
    if exists (select 1 from cron.job_run_details where runid between -100 and -98) then
        raise exception 'old runs stay in the job log';
    end if;
    if not exists (select 1 from cron.job_run_details where runid = -97) or (select count(*) from cron.job_run_details) < v_before + 1 then
        raise exception 'the clean-up took runs of the last week';
    end if;

    -- VACUUM is refused inside a transaction, so the job has to be this one statement and nothing else.
    if v_vacuum is distinct from 'vacuum cron.job_run_details, net._http_response' then
        raise exception 'unexpected command of the nightly vacuum: %', v_vacuum;
    end if;

    v_size := public.database_size_health();
    if (v_size->>'bytes')::bigint < 1024 * 1024 or jsonb_array_length(v_size->'largest') <> 5
       or (v_size->'largest'->0->>'bytes')::bigint < (v_size->'largest'->4->>'bytes')::bigint
       or (v_size->'largest'->0->>'table') !~ '^[a-z_]+[.][a-z_]+$' then
        raise exception 'unexpected size of the database: %', v_size;
    end if;
    if has_function_privilege('anon', 'public.database_size_health()', 'execute')
       or has_function_privilege('authenticated', 'public.database_size_health()', 'execute')
       or not has_function_privilege('service_role', 'public.database_size_health()', 'execute') then
        raise exception 'the size of the database is for the server only';
    end if;
    set local role service_role;
    perform public.database_size_health();
    reset role;
end;
$$;
select 'service logs: ok' as result;
rollback;

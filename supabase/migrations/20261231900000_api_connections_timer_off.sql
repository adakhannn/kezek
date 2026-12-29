-- The timer that kept the connections of the API server ready is taken back (docs/BUGS.md B-105, 30 December 2026).
--
-- 20261231880000 called the site every 20 seconds of the day, and the site used all ten connections before they expired. Pages of a
-- signed-in person opened faster after a pause («Мои записи» 1.2 s instead of 1.9), but the free database has half a gigabyte of memory, and
-- ten connections kept warm take about a tenth of it from everything else. Compared in the night of 29 December, 42 minutes with the timer
-- and 42 minutes right after it had stopped at midnight, a page every 45 seconds, the medians of the site's own time: the home page 1.9 s
-- with it and 1.2 s without, a salon's page 1.1 and 0.8 s, the booking page 0.4 and 0.5 s. The database's own minute job took 92 ms with it,
-- 13 ms without, 6-11 ms in the same minutes of the seven nights before.
--
-- ORDER: before or after the site, it does not matter. The route that asked the function leaves with the same release, and nobody else calls it.
-- Rollback: the statements of 20261231880000 again, with the route GET /api/cron/api-connections of commit 4c9510a1. Worth trying on a
-- database with more memory only.
begin;
set local lock_timeout = '3s';

-- A database without the extensions (the isolated suites) has no timers.
do $$
begin
    if exists (select 1 from pg_namespace where nspname = 'cron') then
        perform cron.unschedule(j.jobid) from cron.job j where j.jobname = 'kezek_api_connections';
    end if;
end;
$$;

drop function public.api_connection_ready();

commit;

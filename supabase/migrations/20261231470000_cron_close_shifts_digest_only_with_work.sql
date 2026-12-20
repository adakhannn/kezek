-- The shift-closing and weekly-digest crons call the website only when there is work (audit A5).
--
-- kezek_close_shifts (every 5 minutes since 20261117090000) called /api/cron/close-shifts 288 times a
-- day; almost every call found nothing, and each is paid Vercel Active CPU. Now the job asks the
-- database first: private.overdue_shift_work_due() is true exactly when claim_overdue_staff_shifts
-- (20261125110000) would claim a row — an open shift whose date is before the business's local today,
-- not reopened in the last 12 hours, with no live claim lease — or when an open shift belongs to a
-- business with an invalid time zone (the worker reports that as a configuration error).
--
-- kezek_weekly_digest (hourly since 20261231120000) builds and sends last week's digest between
-- Monday 08:00 and the end of Tuesday in the business's zone, retries included. It now calls the
-- website only from Monday to Wednesday in Asia/Bishkek (Wednesday covers other zones and late retries):
-- 72 calls a week instead of 168.
--
-- The daily Vercel crons in apps/web/vercel.json stay as a backstop if pg_cron stops.
-- Rollback:
--   select cron.schedule('kezek_close_shifts', '*/5 * * * *', $job$select private.call_cron_endpoint('/api/cron/close-shifts')$job$);
--   select cron.schedule('kezek_weekly_digest', '5 * * * *', $job$select private.call_cron_endpoint('/api/cron/weekly-digest')$job$);
--   drop function private.overdue_shift_work_due();
begin;

create or replace function private.overdue_shift_work_due()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select exists (
            select 1 from public.staff_shifts sh
            join public.businesses b on b.id = sh.biz_id
            join pg_catalog.pg_timezone_names tz on tz.name = coalesce(nullif(btrim(b.tz), ''), 'Asia/Bishkek')
            left join public.staff_shift_close_attempts a on a.shift_id = sh.id
            where sh.status = 'open'
              and sh.shift_date < (now() at time zone tz.name)::date
              and (sh.reopened_at is null or sh.reopened_at <= now() - interval '12 hours')
              and (a.shift_id is null or a.lease_until <= now()))
        or exists (
            select 1 from public.staff_shifts sh
            join public.businesses b on b.id = sh.biz_id
            where sh.status = 'open'
              and not exists (select 1 from pg_catalog.pg_timezone_names
                              where name = coalesce(nullif(btrim(b.tz), ''), 'Asia/Bishkek')));
$$;

revoke all on function private.overdue_shift_work_due() from public, anon, authenticated;
comment on function private.overdue_shift_work_due() is
    'True when /api/cron/close-shifts has a shift to close; the 5-minute cron calls the website only then (20261231470000). Cron only.';

do $$
begin
    if exists (select 1 from pg_namespace where nspname = 'cron') then
        perform cron.schedule('kezek_close_shifts', '*/5 * * * *',
            $job$select private.call_cron_endpoint('/api/cron/close-shifts')
                  where private.overdue_shift_work_due()$job$);
        perform cron.schedule('kezek_weekly_digest', '5 * * * *',
            $job$select private.call_cron_endpoint('/api/cron/weekly-digest')
                  where extract(isodow from now() at time zone 'Asia/Bishkek')::int between 1 and 3$job$);
    end if;
end;
$$;

commit;

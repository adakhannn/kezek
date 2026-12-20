-- The notification cron calls the website every 2 minutes only when a queue holds due work,
-- otherwise every 10 minutes.
--
-- /api/cron/booking-notifications (kezek_booking_notifications, every 2 minutes since
-- 20261117090000) drains six queues and runs the time-based enqueuers. Each call costs about
-- 0.16 s of Vercel Active CPU even when it finds nothing: 720 calls, about 2 minutes a day, a
-- quarter of the Hobby limit by itself. Now the job asks the database first:
--   * private.notification_work_due() — a due row in booking_notification_outbox (available_at),
--     shift / day_off / supply outboxes (next_attempt_at), client_chat_notices (due_at), or
--     desk_log (tell_at); processing rows count too (a crashed lease is retried);
--   * otherwise only at minutes :00, :10, :20 … — for enqueue_booking_reminders (windows of 2 h
--     and 1 h 45 min), review and return reminders, supply reminders and the Sunday summary of
--     days off: all of them select by window with a "not exists" check, so a 10-minute step only
--     delays a reminder by up to 10 minutes and loses none. Pruning runs on those calls too.
-- Rollback: select cron.schedule('kezek_booking_notifications', '*/2 * * * *',
--   $job$select private.call_cron_endpoint('/api/cron/booking-notifications')$job$);
--   drop function private.notification_work_due();
begin;

create or replace function private.notification_work_due()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select exists (select 1 from public.booking_notification_outbox
                    where status in ('pending', 'processing') and available_at <= now())
        or exists (select 1 from public.shift_notification_outbox
                    where status in ('pending', 'processing') and next_attempt_at <= now())
        or exists (select 1 from public.day_off_notification_outbox
                    where status in ('pending', 'processing') and next_attempt_at <= now())
        or exists (select 1 from public.supply_notification_outbox
                    where status in ('pending', 'processing') and next_attempt_at <= now())
        or exists (select 1 from public.client_chat_notices
                    where status in ('pending', 'processing') and due_at <= now())
        or exists (select 1 from public.desk_log where tell_at <= now());
$$;

revoke all on function private.notification_work_due() from public, anon, authenticated;
comment on function private.notification_work_due() is
    'True when a notification queue holds due work; the 2-minute cron calls the website only then (20261231460000). Cron only.';

do $$
begin
    if exists (select 1 from pg_namespace where nspname = 'cron') then
        perform cron.schedule('kezek_booking_notifications', '*/2 * * * *',
            $job$select private.call_cron_endpoint('/api/cron/booking-notifications')
                  where extract(minute from now())::int % 10 = 0 or private.notification_work_due()$job$);
    end if;
end;
$$;

commit;

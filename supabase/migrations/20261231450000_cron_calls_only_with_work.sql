-- The booking-chat backstops call the website only when their queue holds a message.
--
-- Vercel Hobby counts Active CPU per call, and every call of a cron route costs about 0.1 s even
-- when there is nothing to do. kezek_whatsapp_assistant and kezek_whatsapp_inbox ran every 2 minutes
-- (2 × 720 calls a day) although both webhooks answer at once (after()) and the crons only pick up
-- what a webhook run left. Now each job first looks at its own queue in the database:
--   * kezek_whatsapp_assistant: whatsapp_assistant_inbox has a pending or processing row (both
--     channels; the claim also closes stale rows, which are pending/processing too);
--   * kezek_whatsapp_inbox: whatsapp_inbox has a pending or processing row;
--   * kezek_whatsapp_inbox_daily: once a day without the check, for the 30-day pruning the inbox
--     worker does at the end of a run.
-- Without such rows the routes did nothing but answer, so no work is lost.
-- Rollback: schedule both jobs again with the plain call of 20261117090000 / 20261231130000 and
--   select cron.unschedule('kezek_whatsapp_inbox_daily');
begin;

do $$
begin
    if exists (select 1 from pg_namespace where nspname = 'cron') then
        perform cron.schedule('kezek_whatsapp_assistant', '*/2 * * * *',
            $job$select private.call_cron_endpoint('/api/cron/whatsapp-assistant')
                  where exists (select 1 from public.whatsapp_assistant_inbox
                                 where status in ('pending', 'processing'))$job$);
        perform cron.schedule('kezek_whatsapp_inbox', '*/2 * * * *',
            $job$select private.call_cron_endpoint('/api/cron/whatsapp-inbox')
                  where exists (select 1 from public.whatsapp_inbox
                                 where status in ('pending', 'processing'))$job$);
        perform cron.schedule('kezek_whatsapp_inbox_daily', '17 21 * * *',
            $job$select private.call_cron_endpoint('/api/cron/whatsapp-inbox')$job$);
    end if;
end;
$$;

commit;

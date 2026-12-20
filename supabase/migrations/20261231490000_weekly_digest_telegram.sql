-- «Итоги недели» in the owner's Telegram (audit 2026-12-21, P18; docs/digest/WEEKLY_DIGEST.md «Каналы»).
-- weekly_digest_finish_delivery accepted only 'email' and 'push' in p_channels; the worker now also records
-- 'telegram', so a delivered Telegram message is not sent again on a retry. Same definition otherwise
-- (20261231120000). Idempotent.
--
-- Rollback: re-run the definition of 20261231120000 (channels 'email', 'push'); rows that already hold
-- 'telegram' in weekly_digests.channels stay valid (the column has no value check).

create or replace function public.weekly_digest_finish_delivery(p_id uuid, p_lease uuid, p_outcome text, p_error text default null,
    p_channels text[] default '{}')
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_row public.weekly_digests;
    v_status text;
begin
    perform private.weekly_digest_service_guard();
    if p_outcome is null or p_outcome not in ('sent', 'skipped', 'retry', 'failed')
       or exists (select 1 from unnest(coalesce(p_channels, '{}')) c where c not in ('email', 'push', 'telegram')) then
        raise exception using errcode = '22023', message = 'WEEKLY_DIGEST_ARGUMENT_INVALID';
    end if;
    select * into v_row from public.weekly_digests d where d.id = p_id for update;
    if not found or v_row.status <> 'processing' or v_row.lease_token is distinct from p_lease then
        raise exception using errcode = 'PT409', message = 'WEEKLY_DIGEST_LEASE_LOST';
    end if;
    v_status := case when p_outcome = 'retry' and v_row.attempts >= 8 then 'failed'
        when p_outcome = 'retry' then 'pending' else p_outcome end;
    update public.weekly_digests set
        status = v_status,
        channels = (select coalesce(array_agg(distinct c order by c), '{}')
                      from unnest(channels || coalesce(p_channels, '{}')) c),
        next_attempt_at = case when v_status = 'pending'
            then now() + least(interval '12 hours', interval '5 minutes' * power(2, greatest(v_row.attempts - 1, 0)))
            else next_attempt_at end,
        lease_token = null, lease_expires_at = null,
        last_error = case when v_status in ('sent', 'skipped') then null else left(p_error, 200) end,
        sent_at = case when v_status = 'sent' then now() else sent_at end,
        unsubscribe_token = case when v_status = 'pending' then unsubscribe_token end,
        updated_at = now()
     where id = p_id;
    return v_status;
end;
$$;

revoke all on function public.weekly_digest_finish_delivery(uuid, uuid, text, text, text[]) from public, anon, authenticated;
grant execute on function public.weekly_digest_finish_delivery(uuid, uuid, text, text, text[]) to service_role;

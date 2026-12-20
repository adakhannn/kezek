-- B-023: a prepared message to the team keeps the person it is for and what that person must still be in the business.
-- It may wait hours for a retry; whoever lost the right meanwhile no longer gets it. Messages to clients, to the
-- business's own addresses and to a master without an account keep null: there is no account to check.
-- Rows prepared before this migration keep null too and go out as before.
alter table public.booking_notification_deliveries
    add column if not exists recipient_user_id uuid,
    add column if not exists recipient_access text;

do $$ begin
    if not exists (select 1 from pg_constraint where conname = 'booking_notification_deliveries_recipient_check') then
        alter table public.booking_notification_deliveries add constraint booking_notification_deliveries_recipient_check
            check ((recipient_user_id is null) = (recipient_access is null) and (recipient_access is null or recipient_access in ('manager', 'desk', 'staff')));
    end if;
end $$;

comment on column public.booking_notification_deliveries.recipient_access is
    'What recipient_user_id must still be when the message goes out: manager (owner or owner/admin role), desk (also an administrator of the branch, who got the short text), staff (also an active master of the business).';

create or replace function private.team_recipient_allowed(p_user_id uuid, p_access text, p_biz_id uuid, p_branch_id uuid)
returns boolean language sql stable security definer set search_path to 'pg_catalog', 'public' as $$
    select exists (select 1 from public.businesses z where z.id = p_biz_id and z.owner_id = p_user_id)
        or exists (select 1 from public.user_roles u join public.roles k on k.id = u.role_id
            where u.user_id = p_user_id and u.biz_id = p_biz_id and k.key in ('owner', 'admin'))
        or (p_access = 'desk' and exists (select 1 from public.branch_admins a where a.user_id = p_user_id and a.branch_id = p_branch_id))
        or (p_access = 'staff' and exists (select 1 from public.staff s where s.user_id = p_user_id and s.biz_id = p_biz_id and s.is_active is not false));
$$;
revoke all on function private.team_recipient_allowed(uuid, text, uuid, uuid) from public, anon, authenticated;

create or replace function public.prepare_booking_notification_deliveries(p_event_id uuid, p_lease_token uuid, p_deliveries jsonb)
returns void language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare v_event public.booking_notification_outbox; v_delivery jsonb;
begin
    select * into v_event from public.booking_notification_outbox where id=p_event_id for update;
    if not found or v_event.status<>'processing' or v_event.lease_token is distinct from p_lease_token or v_event.lease_until<=clock_timestamp() then
        raise exception 'OUTBOX_LEASE_LOST' using errcode='PT409';
    end if;
    if not exists(select 1 from public.bookings where id=v_event.booking_id and notification_revision=v_event.booking_revision) then
        raise exception 'OUTBOX_EVENT_OBSOLETE' using errcode='PT409';
    end if;
    if v_event.prepared_at is not null then return; end if;
    if p_deliveries is null or jsonb_typeof(p_deliveries)<>'array' or jsonb_array_length(p_deliveries)>200 then
        raise exception 'INVALID_OUTBOX_DELIVERIES' using errcode='22023';
    end if;
    for v_delivery in select value from jsonb_array_elements(p_deliveries) loop
        if octet_length((v_delivery->'payload')::text)>262144 then
            raise exception 'OUTBOX_PAYLOAD_TOO_LARGE' using errcode='22023';
        end if;
        insert into public.booking_notification_deliveries(event_id,delivery_key,channel,payload,recipient_user_id,recipient_access)
            values(p_event_id,v_delivery->>'key',v_delivery->>'channel',v_delivery->'payload',
                (v_delivery->'recipient'->>'userId')::uuid,v_delivery->'recipient'->>'access');
    end loop;
    update public.booking_notification_outbox set prepared_at=now() where id=p_event_id;
end;
$function$;

create or replace function public.begin_booking_notification_delivery(p_event_id uuid, p_lease_token uuid, p_delivery_key text)
returns text language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare v_event public.booking_notification_outbox; v_delivery public.booking_notification_deliveries;
begin
    select * into v_event from public.booking_notification_outbox where id=p_event_id for update;
    if not found or v_event.status<>'processing' or v_event.lease_token is distinct from p_lease_token or v_event.lease_until<=clock_timestamp()+interval '15 seconds' then
        raise exception 'OUTBOX_LEASE_LOST' using errcode='PT409';
    end if;
    if not exists(select 1 from public.bookings where id=v_event.booking_id and notification_revision=v_event.booking_revision) then
        return 'obsolete';
    end if;
    select * into v_delivery from public.booking_notification_deliveries where event_id=p_event_id and delivery_key=p_delivery_key for update;
    if not found then raise exception 'OUTBOX_DELIVERY_NOT_FOUND' using errcode='P0002'; end if;
    if v_delivery.status in ('sent','failed','ambiguous') then return v_delivery.status; end if;
    if (v_delivery.channel<>'email' and v_delivery.status='sending') or
       (v_delivery.channel='email' and v_delivery.first_attempt_at<=now()-interval '23 hours') then
        update public.booking_notification_deliveries set status='ambiguous',last_error_code='provider_outcome_unknown'
            where event_id=p_event_id and delivery_key=p_delivery_key;
        return 'ambiguous';
    end if;
    if v_delivery.recipient_user_id is not null and not (select private.team_recipient_allowed(v_delivery.recipient_user_id,v_delivery.recipient_access,b.biz_id,b.branch_id)
        from public.bookings b where b.id=v_event.booking_id) then
        update public.booking_notification_deliveries set status='failed',last_error_code='recipient_access_lost'
            where event_id=p_event_id and delivery_key=p_delivery_key;
        return 'recipient_gone';
    end if;
    update public.booking_notification_deliveries set status='sending',attempts=attempts+1,
        first_attempt_at=coalesce(first_attempt_at,now()) where event_id=p_event_id and delivery_key=p_delivery_key;
    return 'send';
end;
$function$;

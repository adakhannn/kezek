-- The owner corrects the status of a finished booking within a day (owner's decision of 23 December 2026,
-- docs/OUTSIDE_REVIEW_2026-12-23.md). «Выполнено» and «Не пришёл» were final: one wrong press stayed in the client's history and in
-- the money of the shift for ever.
--
-- 1. private.booking_correction_until(booking): 24 hours from the mark that finished the visit. A correction does not start the
--    day again. private.booking_correctable_until(row) also answers whether it is possible at all (null when it is not).
-- 2. public.correct_booking_status_command: between «Выполнено» (paid) and «Не пришёл» (no_show), the owner only (and a platform
--    administrator), through the site's server. In one transaction with the status:
--    - to «Не пришёл»: the visit's line leaves the shift, an open or a closed one, and the shift is counted again on its own
--      terms (private.shift_money, hours and rate included); the visit goes back to the client's package, the promotion is
--      undone (the existing revert functions). Refused when the client left a review: they were there.
--    - to «Выполнено»: the package or the promotion applies as with the usual «Пришёл». A line that a correction took out of the
--      shift returns as it was: price, discount, tips, materials, way of payment. Without one, or when the package or the promotion
--      is not the same any more, a closed shift of that day takes the line with the sum and the way of payment the owner gives. With
--      an open shift or none, or with «Финансы» off, no money is written here: an open shift takes the line as always.
--    Without p_apply nothing stays: the same steps run in a subtransaction that is rolled back, and the answer shows the money
--    before and after. p_expected_revision is the shift the owner saw.
-- 3. The triggers that must let it through (bodies of 20261228105900 and 20261231310000): the line of a closed shift, and the
--    schedule check of a visit that already took place.
-- 4. client_visit_package_uses.status_correction: a visit given back by a correction may be debited again by the next one
--    (private.visit_package_pick, body of 20261227090200), the same package first; a visit given back by hand still may not.
-- 5. booking_events.shift_line: the line that left the shift, kept with the mark of the correction for the way back (the finance log
--    has only its price). No name of the client in it, no reader outside this command.
-- 6. booking_history: 'correction' (to, until, allowed) and a flag on the corrected events. The kinds stay the same, so an
--    installed app shows a correction as the mark it is. dashboard_bookings_page: 'correctable_until' of a row.
--
-- ORDER: any. The site before this file shows no button; the old site does not read the new keys.
--
-- Rollback: drop function public.correct_booking_status_command(uuid,uuid,uuid,boolean,text,boolean,numeric,text,bigint); run the previous bodies of
--   private.visit_package_pick, public.lock_shift_for_item_write, public.check_explicit_schedule_booking, private.booking_events_record,
--   public.booking_history and public.dashboard_bookings_page (supabase/generated/function-definitions.sql before this file); drop function
--   private.booking_correctable_until(public.bookings), private.booking_correction_until(uuid); the two columns may stay.

begin;

-- It gives way first (supabase/APPLY_MIGRATIONS.md): run it again if it could not get the table.
set local lock_timeout = '800ms';

alter table public.client_visit_package_uses add column if not exists status_correction boolean not null default false;
comment on column public.client_visit_package_uses.status_correction is
    'The visit was given back because the owner corrected the status of the booking (20261231660000), not by hand.';
alter table public.booking_events add column if not exists shift_line jsonb;
comment on column public.booking_events.shift_line is
    'A correction to «Не пришёл»: the line that left the shift, without the client''s name, and the benefit it had. Corrected back, the visit returns as it was.';

create or replace function private.booking_correction_until(p_booking uuid)
returns timestamptz
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    -- The first mark since the visit was last open: a correction is a mark too, and does not start the day again.
    select min(e.created_at) + interval '24 hours'
      from public.booking_events e
     where e.booking_id = p_booking and e.new_status in ('paid', 'no_show')
       and not exists (select 1 from public.booking_events x
            where x.booking_id = p_booking and x.created_at > e.created_at
              and x.old_status in ('paid', 'no_show') and x.new_status not in ('paid', 'no_show'));
$$;
comment on function private.booking_correction_until(uuid) is
    'Until when the owner may correct «Выполнено» or «Не пришёл»: 24 hours from the mark that finished the visit; null without a mark.';
revoke all on function private.booking_correction_until(uuid) from public, anon, authenticated;

create or replace function private.booking_correctable_until(p_booking public.bookings)
returns timestamptz
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select c.until
      from (select case when p_booking.status::text in ('paid', 'no_show') then private.booking_correction_until(p_booking.id) end as until) c
     where c.until > now()
       and not (p_booking.status::text = 'paid' and exists (select 1 from public.reviews r where r.booking_id = p_booking.id));
$$;
comment on function private.booking_correctable_until(public.bookings) is
    'booking_correction_until of a booking that can be corrected now, else null: not finished, too late, or its client left a review.';
revoke all on function private.booking_correctable_until(public.bookings) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.visit_package_pick(p_booking_id uuid, p_only uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_booking record; v_package_id uuid; v_day date; v_services uuid[];
begin
    select b.id, b.biz_id, b.client_id, b.branch_id, b.service_id, b.start_at, coalesce(z.tz, 'Asia/Bishkek') as tz
      into v_booking
      from public.bookings b
      join public.businesses z on z.id = b.biz_id
     where b.id = p_booking_id;
    if v_booking.client_id is null
        or exists(select 1 from public.client_visit_package_uses where booking_id=p_booking_id and reverted_at is null) then return null; end if;
    -- 20261220090000: the package must be valid on the visit's business-local date.
    v_day := coalesce((v_booking.start_at at time zone v_booking.tz)::date, (now() at time zone v_booking.tz)::date);
    v_services := array(select bs.service_id from public.booking_services bs where bs.booking_id = p_booking_id
        union select v_booking.service_id where v_booking.service_id is not null
            and not exists (select 1 from public.booking_services bs where bs.booking_id = p_booking_id));
    -- The package's own terms (D1); a cancelled package never matches; a prepaid package first, then the card that
    -- gives the most, then the earliest expiry; a card giving nothing does not use a visit (M4). Before all of them the one a
    -- correction of the status gave the visit back to (20261231660000). Not a visit before the
    -- sale, nor a booking whose shift line was entered before the sale (S1: created_at only, whatever the line
    -- carries); not a package already reverted for this booking (M2).
    select cvp.id into v_package_id
    from public.client_visit_packages cvp
    join public.visit_package_plans p on p.id = cvp.plan_id
    cross join lateral (select case when cvp.kind = 'prepaid' then null
        else coalesce((private.visit_package_quote(p_booking_id, cvp.id) ->> 'discount_amount')::numeric, 0) end as card_benefit) q
    where cvp.client_id = v_booking.client_id and p.biz_id = v_booking.biz_id
        and (p_only is null or cvp.id = p_only)
        and cvp.cancelled_at is null and cvp.remaining_visits > 0 and cvp.valid_until >= v_day
        and (v_booking.start_at is null or cvp.purchased_at <= v_booking.start_at)
        and (cvp.service_id is null or cvp.service_id = any(v_services))
        and (cvp.branch_ids is null or array_length(cvp.branch_ids, 1) is null or v_booking.branch_id = any(cvp.branch_ids))
        and not exists (select 1 from public.client_visit_package_uses u
            where u.booking_id = p_booking_id and u.client_visit_package_id = cvp.id
              -- 20261231660000: a visit given back only because the status of the booking was corrected is debited again when
              -- the status is corrected back.
              and not (u.reverted_at is not null and u.status_correction))
        and not exists (select 1 from public.staff_shift_items i
            where i.booking_id = p_booking_id and i.created_at < cvp.purchased_at)
        and (cvp.kind = 'prepaid' or q.card_benefit > 0)
    order by exists (select 1 from public.client_visit_package_uses u where u.booking_id = p_booking_id and u.client_visit_package_id = cvp.id
            and u.reverted_at is not null and u.status_correction) desc,
        (cvp.kind <> 'prepaid'), q.card_benefit desc nulls first, cvp.valid_until, cvp.id
    limit 1;
    return v_package_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.lock_shift_for_item_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_shift_id uuid; v_shift record; v_booking record;
begin
    if tg_op='UPDATE' and new.shift_id is distinct from old.shift_id then
        raise exception using errcode='42501',message='SHIFT_ITEM_SCOPE';
    end if;
    -- Client card step 3 (20261228110000): a guest's data deletion blanks the typed client name of the lines of that
    -- guest's bookings, closed shifts too. Only inside business_client_delete_guest_data (the transaction-local flag
    -- names the shift's business) and only that one change: every other column stays as it was.
    if tg_op='UPDATE' and new.client_name='Удалённый пользователь'
       and nullif(current_setting('kezek.client_data_erasure',true),'') is not null
       and (to_jsonb(new)-'client_name')=(to_jsonb(old)-'client_name') then
        select * into v_shift from public.staff_shifts where id=new.shift_id for update;
        if found and v_shift.biz_id::text=current_setting('kezek.client_data_erasure',true) then
            if v_shift.status='open' then
                update public.staff_shifts set ledger_revision=ledger_revision where id=new.shift_id;
            end if;
            return new;
        end if;
    end if;
    v_shift_id:=case when tg_op='DELETE' then old.shift_id else new.shift_id end;
    select * into v_shift from public.staff_shifts where id=v_shift_id for update;
    if found then
        perform public.assert_finance_access(v_shift.biz_id,v_shift.staff_id);
        -- 20261231660000: the owner corrects the status of a finished visit. Only inside correct_booking_status_command (the
        -- transaction-local flag names the booking) the line of that booking leaves or enters a closed shift; the command
        -- counts the shift again.
        if v_shift.status<>'open' and not coalesce(tg_op in ('INSERT','DELETE')
            and (case when tg_op='DELETE' then old.booking_id else new.booking_id end)::text=nullif(current_setting('kezek.status_correction',true),''),false) then
            raise exception using errcode='PT409',message='SHIFT_CLOSED';
        end if;
        if tg_op<>'DELETE' and new.booking_id is not null then
            select * into v_booking from public.bookings where id=new.booking_id for update;
            if not found or v_booking.biz_id is distinct from v_shift.biz_id or v_booking.staff_id is distinct from v_shift.staff_id
                or (v_booking.start_at at time zone public.finance_business_timezone(v_shift.biz_id))::date is distinct from v_shift.shift_date then
                raise exception using errcode='42501',message='SHIFT_BOOKING_SCOPE';
            end if;
            if v_booking.status='cancelled' then raise exception using errcode='22023',message='SHIFT_BOOKING_CANCELLED'; end if;
        end if;
        -- Every writer, including legacy SQL and direct table writes, participates in the fence.
        update public.staff_shifts set ledger_revision=ledger_revision where id=v_shift_id;
    end if;
    if tg_op='DELETE' then return old; end if;
    return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.check_explicit_schedule_booking()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare business_tz text; stays boolean:=false; confirms boolean:=false;
begin
    if TG_OP='UPDATE' then
        -- 20261231280000: the booking keeps its master and lies inside its own time (a visit that ended earlier): it lands nowhere new.
        stays:=old.status::text in ('hold','confirmed','paid') and new.staff_id=old.staff_id and new.branch_id is not distinct from old.branch_id
            and new.start_at>=old.start_at and new.end_at<=old.end_at and new.start_at<new.end_at;
        confirms:=old.status::text='hold' and new.status::text in ('confirmed','paid');
    end if;
    perform 1 from public.staff where id=new.staff_id for update;
    -- 20261231660000: the owner corrects a visit that took place («Не пришёл» to «Выполнено», correct_booking_status_command names
    -- the booking): it lands nowhere new, whatever the schedule became since. Another booking in its time is still refused, by no_overlap.
    if TG_OP='UPDATE' and old.status::text='no_show' and new.status::text='paid'
        and current_setting('kezek.status_correction',true)=new.id::text
        and new.staff_id=old.staff_id and new.branch_id is not distinct from old.branch_id
        and new.start_at=old.start_at and new.end_at=old.end_at then
        return new;
    end if;
    if new.status::text in ('hold','confirmed','paid')
        and (TG_OP='INSERT' or confirms or (not stays and (new.start_at is distinct from old.start_at or new.end_at is distinct from old.end_at
             or new.staff_id is distinct from old.staff_id
             or old.status::text not in ('hold','confirmed','paid'))))
    then
        business_tz:=coalesce((select nullif(btrim(b.tz),'') from public.businesses b where b.id=new.biz_id),'Asia/Bishkek');
        if exists(select 1 from public.staff_time_off t where t.staff_id=new.staff_id and t.cancelled_at is null
            and new.start_at<((t.date_to+1)::timestamp at time zone business_tz)
            and new.end_at>(t.date_from::timestamp at time zone business_tz))
            then raise exception 'SCHEDULE_OUTSIDE_WORKING_HOURS'; end if;
    end if;
    -- 20261231310000: nothing new lands in a closed branch, with schedule versions or without. After the lock of the staff row,
    -- as the absence above: close_branches locks every master of the business before it looks for bookings.
    if new.status::text in ('hold','confirmed','paid')
        and (TG_OP='INSERT' or confirms or (not stays and (new.start_at is distinct from old.start_at or new.end_at is distinct from old.end_at
             or new.staff_id is distinct from old.staff_id or new.branch_id is distinct from old.branch_id
             or old.status::text not in ('hold','confirmed','paid'))))
        and private.booking_in_closed_branch(new.branch_id,new.biz_id,new.start_at,new.end_at)
        then raise exception 'SCHEDULE_OUTSIDE_WORKING_HOURS'; end if;
    if new.status::text in ('hold','confirmed','paid')
        and exists(select 1 from public.staff_schedule_versions where staff_id=new.staff_id)
        and (TG_OP='INSERT' or (not stays and (new.start_at is distinct from old.start_at or new.end_at is distinct from old.end_at
             or new.staff_id is distinct from old.staff_id or new.branch_id is distinct from old.branch_id))
             or (new.status::text in ('confirmed','paid') and old.status::text not in ('confirmed','paid')))
    then
        if not public.schedule_contains_booking(new.staff_id,new.branch_id,new.start_at,new.end_at)
            then raise exception 'SCHEDULE_OUTSIDE_WORKING_HOURS'; end if;
        if exists(select 1 from public.bookings b where b.staff_id=new.staff_id and b.id is distinct from new.id
            and (b.status::text in ('confirmed','paid') or (b.status::text='hold' and b.expires_at>now()))
            and tstzrange(b.start_at,b.end_at,'[)') && tstzrange(new.start_at,new.end_at,'[)'))
            then raise exception 'SCHEDULE_SLOT_TAKEN'; end if;
    end if;
    return new;
end;
$function$;

CREATE OR REPLACE FUNCTION private.booking_events_record()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_stack text;
    v_kind text;
    v_via text;
    v_actor uuid;
    v_role text := 'system';
    v_reason jsonb;
begin
    get diagnostics v_stack = pg_context;
    if new.status is distinct from old.status then
        v_kind := case new.status::text
            when 'cancelled' then 'cancelled' when 'no_show' then 'no_show' when 'paid' then 'attended'
            when 'confirmed' then case when old.status::text in ('cancelled', 'no_show', 'paid') then 'restored' else 'confirmed' end end;
        -- A client's new booking is a hold confirmed in the same command: it was made, nothing happened to it yet.
        if v_kind = 'confirmed' and v_stack ~ '\mcreate_confirmed_booking\(' then return new; end if;
    elsif new.start_at is distinct from old.start_at and new.source is distinct from 'walk_in' then
        v_kind := 'moved';
    elsif new.staff_id is distinct from old.staff_id then
        v_kind := 'staff_changed';
    end if;
    if v_kind is null then return new; end if;

    if v_stack ~ '\m(release_expired_overlapping_holds|purge_expired_holds)\(' then
        v_via := 'job';
    elsif v_stack ~ '\m(walk_in_expire_due|walk_in_close_staff_day)\(' then
        v_via := 'queue';
    elsif v_stack ~ '\mprocess_whatsapp_inbox\(' then
        -- The person who writes from the booking's own number; a guest has no account.
        v_via := 'whatsapp';
        v_actor := new.client_id;
        v_role := 'client';
    elsif v_stack ~ '\m(reschedule_booking_request|(cancel|move)_booking_by_chat_guest)\(' then
        v_via := 'client';
        v_actor := new.client_id;
        v_role := 'client';
    else
        v_actor := coalesce(nullif(current_setting('kezek.booking_actor', true), '')::uuid, auth.uid());
        if v_stack ~ '\mwalk_in_command\(' then v_via := 'queue';
        elsif v_stack ~ '\m(save|close)_staff_shift_command' then v_via := 'shift'; end if;
        -- A client acts as one only for themselves: a manager working in the cabinet or the queue keeps their role.
        v_role := private.booking_actor_role(v_actor, new.biz_id, new.branch_id,
            case when v_stack ~ '\m(cancel_booking_by_business|move_booking_by_business|mark_booking_attendance_command|correct_booking_status_command|(save|close)_staff_shift_command)' then null else new.client_id end);
        v_via := coalesce(v_via, case v_role when 'client' then 'client' when 'system' then 'job' else 'cabinet' end);
    end if;

    -- 20261231220000: a move by the business has a reason too.
    if v_kind in ('cancelled', 'moved', 'staff_changed') then
        v_reason := nullif(current_setting('kezek.booking_reason', true), '')::jsonb;
        if v_reason ->> 'booking_id' is distinct from new.id::text then v_reason := null; end if;
    end if;

    insert into public.booking_events (biz_id, booking_id, kind, actor_id, actor_role, via, reason_code, reason_text,
        old_status, new_status, old_start_at, new_start_at, old_staff_id, new_staff_id, notification_revision, client_told)
    values (new.biz_id, new.id, v_kind, (select u.id from auth.users u where u.id = v_actor), v_role, v_via,
        v_reason ->> 'code', v_reason ->> 'text', old.status::text, new.status::text,
        case when new.start_at is distinct from old.start_at then old.start_at end,
        case when new.start_at is distinct from old.start_at then new.start_at end,
        case when new.staff_id is distinct from old.staff_id then old.staff_id end,
        case when new.staff_id is distinct from old.staff_id then new.staff_id end,
        new.notification_revision, (v_reason ->> 'client_told')::boolean);
    return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.booking_history(p_booking_id uuid, p_actor_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_booking public.bookings;
    v_request public.booking_cancel_requests;
    v_team boolean;
    v_master boolean;
    v_open boolean;
    v_may_cancel boolean;
    v_mine boolean;
begin
    select * into v_booking from public.bookings where id = p_booking_id;
    if not found then raise exception using errcode = 'P0002', message = 'BOOKING_NOT_FOUND'; end if;
    v_team := private.booking_team_access(p_actor_id, v_booking.biz_id, v_booking.branch_id);
    v_master := private.booking_own_master(p_actor_id, v_booking.biz_id, v_booking.staff_id);
    if not v_team and not v_master then
        raise exception using errcode = '42501', message = 'BOOKING_FORBIDDEN';
    end if;
    v_open := private.booking_cancel_open(v_booking);
    if v_open then
        select r.* into v_request from public.booking_cancel_requests r where r.booking_id = p_booking_id and r.status = 'open';
    end if;
    v_mine := v_request.id is not null and v_request.requested_by is not distinct from p_actor_id;
    v_may_cancel := v_open and (v_team or private.booking_master_may_cancel(p_actor_id, v_booking.biz_id, v_booking.staff_id));
    return jsonb_build_object('created_at', v_booking.created_at, 'created_via', v_booking.created_via,
        -- 20261231290000: apart from the events, so an installed app never meets a kind it does not know. Null: not known.
        'created_by', (select jsonb_build_object('actor_role', c.actor_role, 'via', c.via,
                'actor_name', case when c.actor_role <> 'client' then private.booking_actor_name(c.actor_id, c.biz_id) end)
            from public.booking_events c where c.booking_id = p_booking_id and c.kind = 'created' order by c.created_at, c.id limit 1),
        -- 20261231660000: «Выполнено» or «Не пришёл» may still be corrected; the owner does it, the rest of the team reads until when.
        'correction', (select jsonb_build_object('to', case when v_booking.status::text = 'paid' then 'no_show' else 'paid' end,
                'until', c.until, 'allowed', public.finance_can_manage_business(p_actor_id, v_booking.biz_id))
            from (select private.booking_correctable_until(v_booking) as until) c where c.until is not null),
        'request', case when v_request.id is not null then jsonb_build_object('id', v_request.id, 'at', v_request.created_at,
            'staff_name', private.booking_actor_name(v_request.requested_by, v_booking.biz_id), 'mine', v_mine,
            'reason_code', v_request.reason_code, 'reason_text', v_request.reason_text) end,
        'actions', jsonb_build_object('can_cancel', v_may_cancel, 'can_decide', v_team and v_request.id is not null,
            -- 20261231220000: the team moves the booking.
            'can_move', v_team and private.booking_move_refusal(v_booking) is null, 'can_withdraw', v_mine,
            'can_request', v_open and v_master and not v_may_cancel and v_request.id is null
                and (select count(*) from public.booking_cancel_requests r where r.booking_id = p_booking_id and r.status in ('declined', 'withdrawn')) < 3),
        'events', coalesce((
            select jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'at', e.created_at,
                       'actor_role', e.actor_role, 'actor_name', case when e.actor_role <> 'client' then private.booking_actor_name(e.actor_id, e.biz_id) end,
                       'via', e.via, 'reason_code', e.reason_code, 'reason_text', e.reason_text, 'client_told', e.client_told,
                       'correction', e.kind in ('attended', 'no_show') and e.old_status in ('paid', 'no_show'),
                       'after_move', private.booking_event_after_move(e.booking_id, e.kind, e.actor_role, e.notification_revision),
                       'old_start_at', e.old_start_at, 'new_start_at', e.new_start_at,
                       'old_staff_name', (select s.full_name from public.staff s where s.id = e.old_staff_id),
                       'new_staff_name', (select s.full_name from public.staff s where s.id = e.new_staff_id)) order by e.created_at, e.id)
              from (select * from public.booking_events x where x.booking_id = p_booking_id and x.kind <> 'created' order by x.created_at desc, x.id limit 100) e), '[]'::jsonb));
end;
$function$;

CREATE OR REPLACE FUNCTION public.dashboard_bookings_page(p_biz_id uuid, p_status text DEFAULT 'notCancelled'::text, p_branch_id uuid DEFAULT NULL::uuid, p_staff_id uuid DEFAULT NULL::uuid, p_start_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_start_before timestamp with time zone DEFAULT NULL::timestamp with time zone, p_search text DEFAULT NULL::text, p_limit integer DEFAULT 30, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_actor uuid := auth.uid();
    v_statuses public.booking_status[];
    v_exclude_cancelled boolean := false;
    v_raw text := left(nullif(btrim(coalesce(p_search, '')), ''), 100);
    v_pattern text;
    v_hex text;
    v_id_prefix text;
    v_digits text;
    v_limit integer := least(greatest(coalesce(p_limit, 30), 1), 100);
    v_offset integer := least(greatest(coalesce(p_offset, 0), 0), 100000);
    v_result jsonb;
begin
    if p_biz_id is null
       or not (coalesce(auth.role(), '') = 'service_role'
               or coalesce(public.finance_can_manage_business(v_actor, p_biz_id), false)) then
        raise exception 'DASHBOARD_BOOKINGS_FORBIDDEN' using errcode = '42501';
    end if;

    case coalesce(p_status, 'notCancelled')
        when 'notCancelled' then v_exclude_cancelled := true;
        when 'any' then null;
        when 'holdConfirmed' then v_statuses := array['hold', 'confirmed']::public.booking_status[];
        when 'hold', 'confirmed', 'paid', 'cancelled', 'no_show' then v_statuses := array[p_status]::public.booking_status[];
        else raise exception 'DASHBOARD_BOOKINGS_BAD_STATUS' using errcode = '22023';
    end case;

    if v_raw is not null then
        -- a literal substring: the backslash is the LIKE escape character
        v_pattern := '%' || replace(replace(replace(v_raw, chr(92), chr(92) || chr(92)), '%', chr(92) || '%'), '_', chr(92) || '_') || '%';
        -- the list shows '#' and the first 8 characters of the id; dashes are ignored
        v_hex := replace(lower(ltrim(v_raw, '#')), '-', '');
        if v_hex ~ '^[0-9a-f]{4,32}$' then
            v_id_prefix := v_hex;
        end if;
        -- phones are stored as +996555123456 and as free text from the desk (0555 12-34-56)
        if v_raw ~ '^[0-9 ()+.-]+$' and length(regexp_replace(v_raw, '[^0-9]', '', 'g')) >= 3 then
            v_digits := regexp_replace(v_raw, '[^0-9]', '', 'g');
        end if;
    end if;

    with matched as (
        select b.id, b.start_at
          from public.bookings b
         where b.biz_id = p_biz_id
           and (v_statuses is null or b.status = any (v_statuses))
           and (not v_exclude_cancelled or b.status <> 'cancelled')
           and (p_branch_id is null or b.branch_id = p_branch_id)
           and (p_staff_id is null or b.staff_id = p_staff_id)
           and (p_start_from is null or b.start_at >= p_start_from)
           and (p_start_before is null or b.start_at < p_start_before)
           and (v_raw is null
                or (v_id_prefix is not null and replace(b.id::text, '-', '') like v_id_prefix || '%')
                or b.client_name ilike v_pattern
                or b.client_phone ilike v_pattern
                or (v_digits is not null
                    and regexp_replace(coalesce(b.client_phone, ''), '[^0-9]', '', 'g') like '%' || v_digits || '%')
                or (b.client_id is not null and nullif(btrim(b.client_name), '') is null
                    and exists (select 1 from public.profiles pr
                                 where pr.id = b.client_id and pr.full_name ilike v_pattern))
                or exists (select 1 from public.staff s
                            where s.id = b.staff_id and s.biz_id = p_biz_id and s.full_name ilike v_pattern)
                or exists (select 1 from public.services sv
                            where sv.id = b.service_id and sv.biz_id = p_biz_id
                              and (sv.name_ru ilike v_pattern or sv.name_ky ilike v_pattern or sv.name_en ilike v_pattern))
                or exists (select 1 from public.booking_services bs
                             join public.services sv on sv.id = bs.service_id
                            where bs.booking_id = b.id and sv.biz_id = p_biz_id
                              and (sv.name_ru ilike v_pattern or sv.name_ky ilike v_pattern or sv.name_en ilike v_pattern)))
    ), page as (
        select m.id, m.start_at
          from matched m
         order by m.start_at desc, m.id desc
         limit v_limit offset v_offset
    )
    select jsonb_build_object(
        'total', (select count(*) from matched),
        'rows', coalesce((
            select jsonb_agg(jsonb_build_object(
                       'id', b.id,
                       'status', b.status,
                       'start_at', b.start_at,
                       'end_at', b.end_at,
                       'branch_id', b.branch_id,
                       'staff_id', b.staff_id,
                       'client_id', b.client_id,
                       'client_name', coalesce(nullif(btrim(b.client_name), ''), nullif(btrim(pr.full_name), '')),
                       'client_phone', b.client_phone,
                       -- 20261231660000: until when «Выполнено» or «Не пришёл» may be corrected; null when it may not.
                       'correctable_until', private.booking_correctable_until(b),
                       'service', case when sv.id is null then null
                                       else jsonb_build_object('name_ru', sv.name_ru, 'name_ky', sv.name_ky, 'name_en', sv.name_en) end,
                       'staff_name', st.full_name,
                       'booking_services', coalesce((
                           select jsonb_agg(jsonb_build_object(
                                      'duration_min', bs.duration_min,
                                      'service', case when s2.id is null then null
                                                      else jsonb_build_object('name_ru', s2.name_ru, 'name_ky', s2.name_ky, 'name_en', s2.name_en) end)
                                  order by bs.order_index nulls last, bs.id)
                             from public.booking_services bs
                             left join public.services s2 on s2.id = bs.service_id
                            where bs.booking_id = b.id), '[]'::jsonb))
                   order by p.start_at desc, p.id desc)
              from page p
              join public.bookings b on b.id = p.id
              left join public.services sv on sv.id = b.service_id
              left join public.staff st on st.id = b.staff_id
              left join public.profiles pr on pr.id = b.client_id and nullif(btrim(b.client_name), '') is null
        ), '[]'::jsonb))
      into v_result;

    return v_result;
end;
$function$;

create or replace function public.correct_booking_status_command(
    p_booking_id uuid, p_biz_id uuid, p_actor_id uuid, p_attended boolean, p_reason text,
    p_apply boolean default false, p_amount numeric default null, p_payment_method text default null, p_expected_revision bigint default null)
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
set lock_timeout to '5s'
as $function$
declare
    v_role text := coalesce(nullif(current_setting('role', true), 'none'), session_user);
    -- Why the package visit or the promotion came back, in the owner's language (the site gives the words).
    v_reason text := btrim(coalesce(p_reason, ''));
    v_target public.booking_status;
    v_seen public.bookings%rowtype; v_booking public.bookings%rowtype; v_after public.bookings%rowtype;
    v_shift public.staff_shifts%rowtype; v_counted public.staff_shifts%rowtype; v_line public.staff_shift_items%rowtype;
    v_until timestamptz; v_finance boolean;
    v_sign integer := 0; -- the line leaves the shift (-1), enters it (1), or no money moves (0)
    v_kept jsonb; -- {line, benefit}: the line a correction took out of the shift
    v_restored boolean := false; -- it returns as it was
    v_base numeric; v_method text; v_name text; v_benefit jsonb; v_given jsonb; v_pm numeric; v_ps numeric; v_money record; v_use uuid;
begin
    if v_role not in ('service_role', 'postgres', 'supabase_admin') or p_actor_id is null
        or not public.finance_can_manage_business(p_actor_id, p_biz_id) then
        raise exception using errcode = '42501', message = 'BOOKING_FORBIDDEN';
    end if;
    if p_attended is null then raise exception using errcode = '22023', message = 'ATTENDANCE_REQUIRED'; end if;
    if length(v_reason) not between 3 and 500 then raise exception using errcode = '22023', message = 'CORRECTION_REASON_REQUIRED'; end if;
    v_target := case when p_attended then 'paid' else 'no_show' end;

    -- The lock order of save and close: the master, the shift, the booking.
    select * into v_seen from public.bookings where id = p_booking_id;
    if not found then raise exception using errcode = 'P0002', message = 'BOOKING_NOT_FOUND'; end if;
    if v_seen.biz_id is distinct from p_biz_id then raise exception using errcode = '42501', message = 'BOOKING_FORBIDDEN'; end if;
    perform 1 from public.staff where id = v_seen.staff_id for update;
    -- «Финансы» are not switched while the money is counted (docs/BUSINESS_SECTIONS.md).
    perform pg_advisory_xact_lock_shared(hashtextextended('section:' || p_biz_id::text || ':finance', 0));
    v_finance := private.business_section_on(p_biz_id, 'finance');
    select * into v_line from public.staff_shift_items where booking_id = p_booking_id;
    -- One shift a day for a master; a booking's line is always in the shift of its master and day (SHIFT_BOOKING_SCOPE).
    select * into v_shift from public.staff_shifts
     where biz_id = p_biz_id and staff_id = v_seen.staff_id
       and (id = v_line.shift_id or (v_line.id is null
            and shift_date = (v_seen.start_at at time zone public.finance_business_timezone(p_biz_id))::date))
     for update;
    v_booking := public._assert_booking_transition_access(p_booking_id);
    if row(v_booking.biz_id, v_booking.staff_id, v_booking.start_at) is distinct from row(v_seen.biz_id, v_seen.staff_id, v_seen.start_at)
        or (v_line.id is not null and v_shift.id is null) then
        raise exception using errcode = 'PT409', message = 'BOOKING_CHANGED';
    end if;

    v_until := private.booking_correction_until(p_booking_id);
    if v_booking.status = v_target then
        return jsonb_build_object('ok', true, 'status', v_booking.status, 'applied', false, 'already', true, 'until', v_until);
    end if;
    if v_booking.status not in ('paid', 'no_show') then raise exception using errcode = 'PT409', message = 'CORRECTION_NOT_FINISHED'; end if;
    if v_until is null or v_until <= statement_timestamp() then raise exception using errcode = 'PT409', message = 'CORRECTION_TOO_LATE'; end if;
    -- A review says the client was there; without this a bad one could be taken off the rating.
    if not p_attended and exists (select 1 from public.reviews r where r.booking_id = p_booking_id) then
        raise exception using errcode = 'PT409', message = 'CORRECTION_HAS_REVIEW';
    end if;

    if p_attended and v_line.id is null and v_shift.id is not null and v_finance then
        if p_amount::text in ('NaN', 'Infinity', '-Infinity') or p_amount < 0 or p_amount > 100000000 or p_payment_method not in ('cash', 'card', 'transfer') then
            raise exception using errcode = '22023', message = 'CORRECTION_AMOUNT_INVALID';
        end if;
        select e.shift_line into v_kept from public.booking_events e
         where e.booking_id = p_booking_id and e.old_status is distinct from e.new_status order by e.created_at desc, e.id limit 1;
        -- The price before the benefit, as in a line of the shift: given now, or the one the line had, or the price list.
        v_base := round(coalesce(p_amount, (v_kept #>> '{benefit,base}')::numeric, (v_kept #>> '{line,service_amount}')::numeric,
            private.booking_catalog_amount(p_booking_id)), 2);
        v_method := coalesce(p_payment_method, nullif(v_kept #>> '{line,payment_method}', 'package'), 'cash');
    end if;

    begin
        -- The history names who corrected it; the flag opens a closed shift to this booking's line and nothing else.
        perform set_config('kezek.booking_actor', p_actor_id::text, true);
        perform set_config('kezek.status_correction', p_booking_id::text, true);
        if not p_attended then
            v_given := coalesce(v_booking.subscription_applied, v_booking.promotion_applied);
            if v_line.id is not null then
                v_sign := -1;
                v_kept := jsonb_build_object('line', to_jsonb(v_line) - 'client_name' - 'note', 'benefit', private.booking_line_benefit(p_booking_id));
                -- The line first: a visit of a closed shift is otherwise not given back (PACKAGE_USE_SHIFT_CLOSED).
                delete from public.staff_shift_items where id = v_line.id;
            end if;
            for v_use in select u.id from public.client_visit_package_uses u where u.booking_id = p_booking_id and u.reverted_at is null loop
                perform public.revert_visit_package_use(p_biz_id, p_actor_id, v_use, v_reason);
                update public.client_visit_package_uses set status_correction = true where id = v_use;
            end loop;
            if v_booking.promotion_applied is not null then
                perform public.revert_promotion_use(p_biz_id, p_actor_id, p_booking_id, v_reason);
            end if;
            perform public.update_booking_status_no_check(p_booking_id, v_target);
            update public.booking_events set shift_line = v_kept
             where v_sign <> 0 and id = (select e.id from public.booking_events e where e.booking_id = p_booking_id order by e.created_at desc, e.id limit 1);
        elsif v_line.id is not null then
            -- The shift already has the money of this visit, entered by hand: only the status was wrong.
            perform public.update_booking_status_no_check(p_booking_id, v_target);
        else
            if v_kept is not null or v_shift.status = 'closed' then
                perform set_config('kezek.promotion_base', jsonb_build_object(p_booking_id::text, v_base)::text, true);
            end if;
            if v_base = 0 and (p_amount is not null or v_kept is not null)
                and not exists (select 1 from public.client_visit_packages c where c.id = private.visit_package_pick(p_booking_id) and c.kind = 'prepaid') then
                -- A free visit has nothing to discount; without this the price list would be counted (private.promotion_base_amount).
                perform public.update_booking_status_no_check(p_booking_id, v_target);
            else
                perform public.update_booking_status_with_promotion(p_booking_id, v_target);
            end if;
            v_benefit := private.booking_line_benefit(p_booking_id);
            v_restored := v_kept is not null and p_amount is null and v_benefit is not distinct from nullif(v_kept -> 'benefit', 'null'::jsonb);
            v_sign := case when v_restored or (v_finance and v_shift.status = 'closed') then 1 else 0 end;
        end if;
        if p_apply then
            -- The owner saw another shift, or was asked for a sum that has no place any more: the window counts again.
            if (v_sign <> 0 and p_expected_revision is distinct from v_shift.ledger_revision) or (p_attended and p_amount is not null and v_sign <> 1) then
                raise exception using errcode = 'PT409', message = 'SHIFT_STALE';
            end if;
            if v_sign = 1 and p_amount is null and not v_restored then raise exception using errcode = '22023', message = 'CORRECTION_AMOUNT_REQUIRED'; end if;
        end if;
        select * into v_after from public.bookings where id = p_booking_id;
        if v_after.status is distinct from v_target then raise exception using errcode = 'P0001', message = 'CORRECTION_UNCONFIRMED'; end if;
        if p_attended then v_given := coalesce(v_after.subscription_applied, v_after.promotion_applied); end if;

        if v_sign = 1 then
            v_name := left(coalesce(nullif(btrim(v_after.client_name), ''), (select nullif(btrim(pr.full_name), '') from public.profiles pr where pr.id = v_after.client_id)), 200);
        end if;
        if v_restored then
            insert into public.staff_shift_items select r.* from jsonb_populate_record(null::public.staff_shift_items,
                (v_kept -> 'line') || jsonb_build_object('id', gen_random_uuid(), 'shift_id', v_shift.id, 'client_name', v_name)) r
            returning * into v_line;
        elsif v_sign = 1 then
            -- The tips and the materials of a line that left the shift return with it whatever the price is now.
            insert into public.staff_shift_items (shift_id, booking_id, client_name, service_name, service_amount, consumables_amount, tip_amount,
                payment_method, benefit_price, discount_amount, package_amount, benefit_base)
            values (v_shift.id, p_booking_id, v_name,
                left(coalesce(
                    (select string_agg(s.name_ru, ', ' order by bs.order_index nulls last, bs.id) from public.booking_services bs
                        join public.services s on s.id = bs.service_id where bs.booking_id = p_booking_id),
                    (select s.name_ru from public.services s where s.id = v_after.service_id)), 200),
                coalesce((v_benefit ->> 'final')::numeric, v_base),
                coalesce((v_kept #>> '{line,consumables_amount}')::numeric, 0), coalesce((v_kept #>> '{line,tip_amount}')::numeric, 0),
                case when coalesce((v_benefit ->> 'package_only')::boolean, false) then 'package' else v_method end,
                (v_benefit ->> 'final')::numeric, coalesce((v_benefit ->> 'discount')::numeric, 0),
                coalesce((v_benefit ->> 'package_amount')::numeric, 0), (v_benefit ->> 'base')::numeric)
            returning * into v_line;
        end if;

        if v_sign <> 0 then
            -- The shift changes by exactly this line. A closed one keeps the terms, hours and rate it was closed with; an open one
            -- has no hours yet (as in recompute_open_shift_totals).
            v_pm := v_shift.percent_master; v_ps := v_shift.percent_salon;
            if v_shift.status = 'open' and not private.shift_uses_own_terms(v_shift) then
                select s.percent_master, s.percent_salon into v_pm, v_ps from public.staff s where s.id = v_shift.staff_id;
            end if;
            select * into v_money from private.shift_money(
                greatest(coalesce(v_shift.total_amount, 0) + v_sign * v_line.service_amount, 0),
                greatest(coalesce(v_shift.consumables_amount, 0) + v_sign * v_line.consumables_amount, 0),
                greatest(coalesce(v_shift.discount_amount, 0) + v_sign * v_line.discount_amount, 0),
                v_pm, v_ps, case when v_shift.status = 'closed' then v_shift.hours_worked end, case when v_shift.status = 'closed' then v_shift.hourly_rate end);
            update public.staff_shifts set total_amount = v_money.total_amount, consumables_amount = v_money.consumables_amount,
                discount_amount = greatest(coalesce(discount_amount, 0) + v_sign * v_line.discount_amount, 0),
                tips_amount = greatest(coalesce(tips_amount, 0) + v_sign * v_line.tip_amount, 0),
                master_share = v_money.master_share, salon_share = v_money.salon_share,
                guaranteed_amount = case when status = 'closed' then v_money.guaranteed_amount else guaranteed_amount end,
                topup_amount = case when status = 'closed' then v_money.topup_amount else topup_amount end
             where id = v_shift.id returning * into v_counted;
            if v_shift.status = 'closed' then
                perform public.update_shift_aggregates(v_shift.staff_id, v_shift.biz_id, v_shift.shift_date, 0, 0, 0, 0, 0, 0);
            end if;
        end if;
        -- A visit of the live queue ends there the same way.
        update public.walk_in_queue_entries set status = case when p_attended then 'done' else 'skipped' end,
                close_reason = case when p_attended then null else 'no_show' end
         where booking_id = p_booking_id and status in ('done', 'skipped');

        if not coalesce(p_apply, false) then raise exception using errcode = 'P0001', message = 'CORRECTION_PREVIEW_ROLLBACK'; end if;
        perform set_config('kezek.promotion_base', '', true);
        perform set_config('kezek.status_correction', '', true);
        perform set_config('kezek.booking_actor', '', true);
    exception
        -- «Не пришёл» gave the time to somebody else.
        when exclusion_violation then raise exception using errcode = 'PT409', message = 'CORRECTION_TIME_TAKEN';
        when others then
            if sqlerrm <> 'CORRECTION_PREVIEW_ROLLBACK' then raise; end if;
    end;

    return jsonb_build_object('ok', true, 'status', v_target, 'applied', coalesce(p_apply, false), 'already', false, 'until', v_until,
        -- What becomes of the money: the shift is counted again; the shift already has the visit, entered by hand; its open shift takes the
        -- line as always; or no money at all.
        'money', case when v_sign <> 0 then 'moved' when p_attended and v_line.id is not null then 'entered'
            when p_attended and v_finance and v_shift.status = 'open' then 'to_enter' else 'none' end,
        -- Given back to the client (to «Не пришёл») or used (to «Выполнено»).
        'benefit', case when v_given ? 'client_visit_package_id' then jsonb_build_object('kind', 'package',
                'name_ru', v_given ->> 'plan_name_ru', 'name_ky', v_given ->> 'plan_name_ky', 'name_en', v_given ->> 'plan_name_en')
            when v_given ? 'promotion_id' then (select jsonb_build_object('kind', 'promotion',
                'name_ru', coalesce(p.title_ru, v_given ->> 'promotion_title'), 'name_ky', p.title_ky, 'name_en', p.title_en)
                from (select 1) one left join public.branch_promotions p on p.id = (v_given ->> 'promotion_id')::uuid) end,
        'line', case when v_sign <> 0 then jsonb_build_object('amount', v_line.service_amount, 'discount', v_line.discount_amount,
            'tips', v_line.tip_amount, 'consumables', v_line.consumables_amount, 'payment_method', v_line.payment_method, 'restored', v_restored) end,
        -- The owner gives the price (before the benefit); «base» is the one counted here, 0 when nothing says it. A restored line asks nothing.
        'sum', case when v_sign = 1 and not v_restored then jsonb_build_object('base', v_base) end,
        'shift', case when v_shift.id is not null then jsonb_build_object('id', v_shift.id, 'day', v_shift.shift_date, 'status', v_shift.status,
            'revision', v_shift.ledger_revision,
            'before', case when v_sign <> 0 then jsonb_build_object('total', coalesce(v_shift.total_amount, 0),
                'master', coalesce(v_shift.master_share, 0), 'salon', coalesce(v_shift.salon_share, 0)) end,
            'after', case when v_sign <> 0 then jsonb_build_object('total', v_counted.total_amount,
                'master', v_counted.master_share, 'salon', v_counted.salon_share) end) end);
end;
$function$;

comment on function public.correct_booking_status_command(uuid, uuid, uuid, boolean, text, boolean, numeric, text, bigint) is
    'The owner corrects «Выполнено» to «Не пришёл» or back within 24 hours, with the money of the shift; without p_apply only the preview.';
revoke all on function public.correct_booking_status_command(uuid, uuid, uuid, boolean, text, boolean, numeric, text, bigint) from public, anon, authenticated;
grant execute on function public.correct_booking_status_command(uuid, uuid, uuid, boolean, text, boolean, numeric, text, bigint) to service_role;

commit;

-- The live queue and bookings by time, part 1 of 2: a visit over somebody's time (docs/WALK_IN_QUEUE.md, «Очередь и запись вместе»).
--
-- A master takes a person of the queue while a booking still holds that minute: the client who booked did not come, is a few
-- minutes away, or the working day ends in the middle of the haircut. The calendar could not hold both rows, so the queue visit
-- kept a later slot nobody needed, and «Готово» wrote a visit that took place as «Отменено».
--
-- 1. bookings.off_calendar: this queue visit goes on over time that belongs to somebody else, or past the working day. It holds no
--    time of the calendar: no_overlap leaves it out, and so does check_explicit_schedule_booking when a booking that has its time
--    already is confirmed or marked. A new booking or a move still cannot take that time, and the free times offered to clients count
--    it as busy, because the master is. Only visits of the live queue may have it.
-- 2. no_overlap with «and not off_calendar».
-- 3. public.check_explicit_schedule_booking (body of 20261231660000) and private.release_expired_overlapping_holds (body of
--    20261119100000: the same rows, named with the new predicate so the index of no_overlap still serves it).
-- 4. public.correct_booking_status_command (body of 20261231660000): «Не пришёл» gives the time to the people who wait, so a correction to
--    «Выполнено» met a queue visit there every time (CORRECTION_TIME_TAKEN). Both visits took place: the one of the queue is off_calendar.
--
-- ORDER: before 20261231690000 and before the site. Until then only a correction to «Выполнено» (point 4) writes the column, and only for a
-- visit of the queue.
--
-- Rollback: leave this migration in place and roll back 20261231690000 only: the correction goes on working, nothing else writes the column,
--   and the constraint is the old one for every other row. To take it out all the same, first give each active off_calendar row that
--   overlaps another booking a time of its own (those visits took place: they must not become «Отменено»), then put back no_overlap
--   without the predicate and the three previous bodies, and drop the column.

begin;

set local lock_timeout = '5s';

alter table public.bookings add column if not exists off_calendar boolean not null default false;
comment on column public.bookings.off_calendar is
    'A visit of the live queue that goes on over somebody else''s time or past the working day: it holds no time of the calendar (no_overlap leaves it out). Set by the queue commands, private.walk_in_replan and correct_booking_status_command.';

do $$
begin
    if not exists (select 1 from pg_constraint where conrelid = 'public.bookings'::regclass and conname = 'bookings_off_calendar_queue_only') then
        alter table public.bookings add constraint bookings_off_calendar_queue_only check (not off_calendar or source is not distinct from 'walk_in');
    end if;
    if not exists (select 1 from pg_constraint where conrelid = 'public.bookings'::regclass and conname = 'no_overlap'
                     and pg_get_constraintdef(oid) ~ 'off_calendar') then
        alter table public.bookings drop constraint no_overlap;
        alter table public.bookings add constraint no_overlap exclude using gist (staff_id with =, time_range with &&)
            where (status = any (array['hold'::public.booking_status, 'confirmed'::public.booking_status, 'paid'::public.booking_status]) and not off_calendar);
    end if;
end
$$;

CREATE OR REPLACE FUNCTION public.check_explicit_schedule_booking()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare business_tz text; stays boolean:=false; confirms boolean:=false; back boolean:=false;
begin
    if TG_OP='UPDATE' then
        -- 20261231280000: the booking keeps its master and lies inside its own time (a visit that ended earlier): it lands nowhere new.
        stays:=old.status::text in ('hold','confirmed','paid') and new.staff_id=old.staff_id and new.branch_id is not distinct from old.branch_id
            and new.start_at>=old.start_at and new.end_at<=old.end_at and new.start_at<new.end_at and not old.off_calendar;
        -- 20261231680000: a queue visit that comes back to the calendar lands there anew.
        back:=old.off_calendar and not new.off_calendar;
        confirms:=old.status::text='hold' and new.status::text in ('confirmed','paid');
    end if;
    perform 1 from public.staff where id=new.staff_id for update;
    -- 20261231680000: a queue visit over somebody's time or past the working day holds no time of the calendar: nothing to check.
    if new.off_calendar then return new; end if;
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
             or new.staff_id is distinct from old.staff_id or back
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
             or new.staff_id is distinct from old.staff_id or new.branch_id is distinct from old.branch_id or back
             or old.status::text not in ('hold','confirmed','paid'))))
        and private.booking_in_closed_branch(new.branch_id,new.biz_id,new.start_at,new.end_at)
        then raise exception 'SCHEDULE_OUTSIDE_WORKING_HOURS'; end if;
    if new.status::text in ('hold','confirmed','paid')
        and exists(select 1 from public.staff_schedule_versions where staff_id=new.staff_id)
        and (TG_OP='INSERT' or (not stays and (new.start_at is distinct from old.start_at or new.end_at is distinct from old.end_at
             or new.staff_id is distinct from old.staff_id or new.branch_id is distinct from old.branch_id or back))
             or (new.status::text in ('confirmed','paid') and old.status::text not in ('confirmed','paid')))
    then
        if not public.schedule_contains_booking(new.staff_id,new.branch_id,new.start_at,new.end_at)
            then raise exception 'SCHEDULE_OUTSIDE_WORKING_HOURS'; end if;
        if exists(select 1 from public.bookings b where b.staff_id=new.staff_id and b.id is distinct from new.id
            -- 20261231680000: a visit off the calendar is in nobody's way, but the master is busy with it: no new place on top of it.
            -- The queue that plans its own tickets anew (kezek.queue_replan, 20261231690000) has counted them already.
            and (not b.off_calendar or (coalesce(current_setting('kezek.queue_replan',true),'')<>'1'
                 and (TG_OP='INSERT' or new.staff_id is distinct from old.staff_id
                      or new.start_at is distinct from old.start_at or new.end_at is distinct from old.end_at)))
            and (b.status::text in ('confirmed','paid') or (b.status::text='hold' and b.expires_at>now()))
            and tstzrange(b.start_at,b.end_at,'[)') && tstzrange(new.start_at,new.end_at,'[)'))
            then raise exception 'SCHEDULE_SLOT_TAKEN'; end if;
    end if;
    return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION private.release_expired_overlapping_holds()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
begin
    if new.status not in ('hold', 'confirmed', 'paid') then
        return new;
    end if;
    -- An active booking keeping its staff member and time cannot meet a new conflict.
    if tg_op = 'UPDATE'
        and old.status in ('hold', 'confirmed', 'paid')
        and new.staff_id is not distinct from old.staff_id
        and new.start_at is not distinct from old.start_at
        and new.end_at is not distinct from old.end_at then
        return new;
    end if;
    if not exists (
        select 1
          from public.bookings b
         where b.staff_id = new.staff_id
           and b.status = 'hold'
           and b.expires_at <= now()
           and not b.off_calendar
           and b.id is distinct from new.id
           and b.time_range && tstzrange(new.start_at, new.end_at, '[)')
    ) then
        return new;
    end if;
    begin
        update public.bookings
           set status = 'cancelled', expires_at = null
         where id in (
            select b.id
              from public.bookings b
             where b.staff_id = new.staff_id
               and b.status = 'hold'
               and b.expires_at <= now()
               and not b.off_calendar
               and b.id is distinct from new.id
               and b.time_range && tstzrange(new.start_at, new.end_at, '[)')
               for update skip locked
         );
    exception when others then
        raise warning 'expired holds overlapping booking % were not released: %', new.id, sqlerrm;
    end;
    return new;
end;
$function$
;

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
        if p_attended then
            -- 20261231680000: «Не пришёл» gave the time to somebody from the live queue, and this visit took place all the same. Both did: the one of
            -- the queue goes on over the time of the other. An ordinary booking in this time is still in the way (no_overlap).
            update public.bookings q set off_calendar = true
             where q.staff_id = v_booking.staff_id and q.id <> p_booking_id and q.source = 'walk_in' and not q.off_calendar
               and q.status in ('confirmed', 'paid') and q.time_range && v_booking.time_range;
            if v_booking.source = 'walk_in' and exists (select 1 from public.bookings o
                where o.staff_id = v_booking.staff_id and o.id <> p_booking_id and not o.off_calendar
                  and o.status in ('hold', 'confirmed', 'paid') and o.time_range && v_booking.time_range) then
                update public.bookings set off_calendar = true where id = p_booking_id;
            end if;
        end if;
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

commit;

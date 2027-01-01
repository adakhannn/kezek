-- W-025: a booking keeps the price it was made at. The owner raised a price and the page of an earlier booking showed the new one.
-- W-024: a guest (no account) cancels the booking from its page: the link and the last four digits of the phone it was made with.
-- Bookings made before this migration have no price of their own and follow the price list, as they did.

-- Adding empty columns and two triggers needs each table for an instant; if it is busy the whole file gives way and may be run again.
begin;
set local lock_timeout = '3s';

alter table public.bookings add column price_from numeric, add column price_to numeric;
comment on column public.bookings.price_from is 'Price of service_id on the day of the booking; null before 20270102100000 (then the price list).';

-- Every way to make a booking (site, app, cabinet, queue, chat) inserts here: the price is taken in one place, never from the caller.
create function private.booking_price_taken()
returns trigger
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
begin
    if tg_op = 'UPDATE' and new.service_id is not distinct from old.service_id then return new; end if;
    select s.price_from, s.price_to into new.price_from, new.price_to from public.services s where s.id = new.service_id;
    return new;
end;
$function$;
revoke all on function private.booking_price_taken() from public, anon, authenticated;

create trigger bookings_price_taken before insert or update of service_id on public.bookings
    for each row execute function private.booking_price_taken();
create trigger booking_services_price_taken before insert or update of service_id on public.booking_services
    for each row execute function private.booking_price_taken();

CREATE OR REPLACE FUNCTION private.booking_catalog_amount(p_booking_id uuid)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    with lines as (
        select coalesce(bs.price_from, s.price_from) as price_from, coalesce(bs.price_to, s.price_to) as price_to
        from public.booking_services bs
        left join public.services s on s.id = bs.service_id
        where bs.booking_id = p_booking_id
        union all
        select coalesce(b.price_from, s.price_from) as price_from, coalesce(b.price_to, s.price_to) as price_to
        from public.bookings b
        left join public.services s on s.id = b.service_id
        where b.id = p_booking_id
          and not exists (select 1 from public.booking_services bs where bs.booking_id = p_booking_id)
    )
    select coalesce(sum(case
        when price_from is not null and price_to is not null then round((price_from::numeric + price_to::numeric) / 2, 2)
        else coalesce(price_from, price_to, 0)::numeric end), 0)
    from lines;
$function$;

CREATE OR REPLACE FUNCTION private.visit_package_quote(p_booking_id uuid, p_package_id uuid, p_base numeric DEFAULT NULL::numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_pkg record; v_covered_catalog numeric; v_covered_lines integer; v_other_lines integer;
    v_base numeric; v_covered numeric; v_uncovered numeric; v_final_covered numeric;
begin
    select cvp.id, cvp.kind, cvp.service_id, cvp.discount_type, cvp.discount_value into v_pkg
      from public.client_visit_packages cvp where cvp.id = p_package_id;
    if not found then return null; end if;
    with lines as (
        select bs.service_id, coalesce(bs.price_from, s.price_from) as price_from, coalesce(bs.price_to, s.price_to) as price_to
          from public.booking_services bs left join public.services s on s.id = bs.service_id
         where bs.booking_id = p_booking_id
        union all
        select b.service_id, coalesce(b.price_from, s.price_from) as price_from, coalesce(b.price_to, s.price_to) as price_to
          from public.bookings b left join public.services s on s.id = b.service_id
         where b.id = p_booking_id
           and not exists (select 1 from public.booking_services bs where bs.booking_id = p_booking_id)
    ), priced as (
        select service_id,
            case when price_from is not null and price_to is not null then round((price_from::numeric + price_to::numeric) / 2, 2)
                else coalesce(price_from, price_to, 0)::numeric end as price,
            (v_pkg.service_id is null or service_id = v_pkg.service_id) as covered
        from lines
    )
    -- 20261227090200 (N5): a package of one service covers one line of it; a service-less package the whole booking.
    select case when v_pkg.service_id is null then coalesce(sum(price) filter (where covered), 0)
                else coalesce(max(price) filter (where covered), 0) end,
           count(*) filter (where covered), count(*) filter (where not covered)
      into v_covered_catalog, v_covered_lines, v_other_lines
      from priced;
    if v_covered_lines = 0 then return null; end if;
    if v_pkg.service_id is not null and v_covered_lines > 1 then
        v_other_lines := v_other_lines + v_covered_lines - 1;
    end if;
    v_base := greatest(coalesce(p_base, private.promotion_base_amount(p_booking_id), 0), 0);
    v_covered := case when v_other_lines = 0 then v_base else least(v_covered_catalog, v_base) end;
    v_uncovered := v_base - v_covered;
    if v_pkg.kind = 'prepaid' then
        return jsonb_build_object('kind', 'prepaid', 'base_amount', v_base, 'covered_amount', v_covered,
            'uncovered_amount', v_uncovered, 'discount_amount', 0);
    end if;
    v_final_covered := greatest(0, case when v_pkg.discount_type = 'percent'
        then round(v_covered * (1 - least(greatest(v_pkg.discount_value, 0), 100) / 100), 2)
        else least(greatest(v_pkg.discount_value, 0), v_covered) end);
    return jsonb_build_object('kind', 'discount_card', 'base_amount', v_base, 'covered_amount', v_covered,
        'uncovered_amount', v_uncovered, 'discount_amount', v_covered - v_final_covered,
        'final_covered', v_final_covered, 'final_amount', v_final_covered + v_uncovered);
end;
$function$;

CREATE OR REPLACE FUNCTION public.booking_receipt_public(p_id uuid)
 RETURNS TABLE(id uuid, status booking_status, start_at timestamp with time zone, end_at timestamp with time zone, staff_name text, services jsonb, tz text, salon jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select b.id, b.status, b.start_at, b.end_at, st.full_name,
    case when exists(select 1 from public.booking_services bs where bs.booking_id=b.id)
      then (select jsonb_agg(jsonb_build_object(
        'name_ru',s.name_ru,'name_ky',s.name_ky,'name_en',s.name_en,
        'duration_min',bs.duration_min,'price_from',coalesce(bs.price_from,s.price_from),'price_to',coalesce(bs.price_to,s.price_to)) order by bs.order_index,bs.service_id)
        from public.booking_services bs join public.services s on s.id=bs.service_id
        where bs.booking_id=b.id)
      else jsonb_build_array(jsonb_build_object(
        'name_ru',primary_service.name_ru,'name_ky',primary_service.name_ky,
        'name_en',primary_service.name_en,'duration_min',primary_service.duration_min,
        'price_from',coalesce(b.price_from,primary_service.price_from),'price_to',coalesce(b.price_to,primary_service.price_to)))
    end,
    coalesce(nullif(btrim(biz.tz),''),'Asia/Bishkek'),
    jsonb_build_object(
      'name',biz.name,
      -- The page of a salon that is not approved does not open: no link to it.
      'slug',case when biz.is_approved then biz.slug end,
      'phones',biz.phones,'contact_phone',biz.contact_phone,'contact_whatsapp',biz.contact_whatsapp,
      'branch',case when br.id is not null then jsonb_build_object(
        'name',br.name,'address',br.address,'lat',br.lat,'lon',br.lon,
        'contact_phone',br.contact_phone,'contact_whatsapp',br.contact_whatsapp,
        'inherit_business_contacts',br.inherit_business_contacts) end)
  from public.bookings b
  join public.staff st on st.id=b.staff_id
  join public.services primary_service on primary_service.id=b.service_id
  join public.businesses biz on biz.id=b.biz_id
  left join public.branches br on br.id=b.branch_id
  where b.id=p_id;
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
                       -- 20261231690000: a visit of the live queue; its time moves with the queue.
                       'walk_in', b.source is not distinct from 'walk_in',
                       -- 20261231760000: the client's wish, and what the visit costs at the price of the day it was booked (20270102100000): the sum over its
                       -- services, null without a price. What was really paid is in the shift.
                       'client_note', b.client_note,
                       'price_from', nullif(price.low, 0),
                       'price_to', nullif(price.high, 0),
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
              left join lateral (
                  select sum(l.price_from) as low, sum(l.price_to) as high
                    from (select coalesce(bs3.price_from, s3.price_from) as price_from, coalesce(bs3.price_to, s3.price_to) as price_to
                            from public.booking_services bs3 join public.services s3 on s3.id = bs3.service_id
                           where bs3.booking_id = b.id
                          union all
                          select coalesce(b.price_from, sv.price_from), coalesce(b.price_to, sv.price_to)
                           where not exists (select 1 from public.booking_services bs4 where bs4.booking_id = b.id)) l
              ) price on true
        ), '[]'::jsonb))
      into v_result;

    return v_result;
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
    elsif v_stack ~ '\m(reschedule_booking_request|(cancel|move)_booking_by_chat_guest|cancel_booking_by_guest)\(' then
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

create function public.cancel_booking_by_guest(p_booking_id uuid, p_phone_end text)
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
set lock_timeout to '5s'
as $function$
declare
    v_booking public.bookings;
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'BOOKING_FORBIDDEN';
    end if;
    -- A booking of an account is cancelled by its owner after signing in.
    if not exists (select 1 from public.bookings b where b.id = p_booking_id and b.client_id is null) then
        raise exception using errcode = 'P0002', message = 'BOOKING_NOT_FOUND';
    end if;
    -- Locks staff, then the booking: the repeat and the start are read under them.
    v_booking := public._assert_booking_transition_access(p_booking_id);
    if v_booking.client_id is not null then raise exception using errcode = 'P0002', message = 'BOOKING_NOT_FOUND'; end if;
    -- The link may have been sent to somebody else: the phone tells the person who booked.
    if p_phone_end is null or p_phone_end !~ '^[0-9]{4}$'
        or right(regexp_replace(coalesce(v_booking.client_phone, ''), '[^0-9]', '', 'g'), 4) <> p_phone_end then
        raise exception using errcode = 'P0001', message = 'BOOKING_PHONE_MISMATCH';
    end if;
    if v_booking.status = 'cancelled' then return jsonb_build_object('ok', true, 'already_cancelled', true); end if;
    if v_booking.start_at <= now() then
        raise exception using errcode = 'P0001', message = 'BOOKING_ALREADY_STARTED';
    end if;
    perform public.cancel_booking(p_booking_id);
    return jsonb_build_object('ok', true, 'already_cancelled', false);
end;
$function$;
revoke all on function public.cancel_booking_by_guest(uuid, text) from public, anon, authenticated;
grant execute on function public.cancel_booking_by_guest(uuid, text) to service_role;

notify pgrst, 'reload schema';
commit;

-- «Пожелание к записи»: what the client asks of the salon with this very visit, in their own words (up to 300 characters, one line).
-- And the price of the visit in the owner's list.
--
-- 1. public.bookings.client_note. Read by whoever reads the booking: the client, the master of the visit, the owner, and an administrator
--    of the branch through the server. It is the client's own text, not a note about the client (public.business_client_notes stays apart).
-- 2. public.create_confirmed_booking (body of 20261231730000) takes "client_note" from a client with an account and from a guest. Not a
--    part of the request's hash: the same visit sent again after a lost answer is the same booking, with the wish as it was typed last,
--    or without one when it was removed.
-- 3. The wish leaves with the client's other data: account deleted or guest erased by the salon (trigger, same condition as
--    booking_events_forget), retention (public.anonymize_old_bookings_pii, body of 20261231200000).
-- 4. public.dashboard_bookings_page (body of 20261231690000) answers client_note, price_from and price_to. Only owners call it: an
--    administrator has the desk, without prices.
--
-- ORDER: before the site, which reads the column. The previous site and installed apps neither send nor read it.
-- Rollback: the previous site first, then create_confirmed_booking of 20261231730000 (with its revoke and grant), dashboard_bookings_page of
--   20261231690000, anonymize_old_bookings_pii of 20261231200000;
--   drop trigger booking_client_note_forget on public.bookings;
--   drop function private.booking_client_note_forget();
--   drop function private.booking_client_note(jsonb);
--   alter table public.bookings drop column client_note;

begin;

set local lock_timeout = '5s';

alter table public.bookings add column client_note text
    constraint bookings_client_note_length check (char_length(client_note) between 1 and 300);
comment on column public.bookings.client_note is
    'What the client asks of the salon with this visit, in their own words: one line, up to 300 characters. Cleared with the client''s data.';

-- A line break, a tab or any other control character is a space; nothing typed is null.
create or replace function private.booking_client_note(p_value jsonb)
returns text
language plpgsql
immutable
set search_path to 'pg_catalog'
as $function$
declare
    v_note text;
begin
    if p_value is null or p_value = 'null'::jsonb then return null; end if;
    if jsonb_typeof(p_value) = 'string' then
        v_note := btrim(regexp_replace(p_value #>> '{}', '[[:cntrl:][:space:]]+', ' ', 'g'));
    end if;
    if v_note is null or char_length(v_note) > 300 then
        raise exception using errcode = '22023', message = 'INVALID_BOOKING_REQUEST';
    end if;
    return nullif(v_note, '');
end;
$function$;
revoke all on function private.booking_client_note(jsonb) from public;

create or replace function private.booking_client_note_forget()
returns trigger
language plpgsql
set search_path to 'pg_catalog'
as $function$
begin
    new.client_note := null;
    return new;
end;
$function$;
revoke all on function private.booking_client_note_forget() from public;

create trigger booking_client_note_forget
    before update of client_id, client_name, client_phone, client_email on public.bookings
    for each row
    when (new.client_note is not null
          and ((old.client_id is not null and new.client_id is null)
               or (old.client_name is distinct from new.client_name and new.client_name in ('Удалённый пользователь', 'Anonymized'))))
    execute function private.booking_client_note_forget();

CREATE OR REPLACE FUNCTION public.anonymize_old_bookings_pii(p_older_than_days integer DEFAULT 2555)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_updated_count integer;
begin
    update public.bookings
    set
        client_name = case when trim(coalesce(client_name, '')) <> '' then 'Anonymized' else client_name end,
        client_phone = null,
        client_email = null,
        client_note = null
    where start_at < timezone('utc'::text, now()) - (p_older_than_days || ' days')::interval
      and (client_name is not null or client_phone is not null or client_email is not null or client_note is not null);
    get diagnostics v_updated_count = row_count;
    -- Typed cancellation reasons of the same age, bookings of accounts without a typed name included (20261231160000).
    update public.booking_events e set reason_text = null
      from public.bookings b
     where b.id = e.booking_id and e.reason_text is not null
       and b.start_at < timezone('utc'::text, now()) - (p_older_than_days || ' days')::interval;
    -- What a master typed in «Не смогу принять» (20261231200000).
    update public.booking_cancel_requests r set reason_text = null
      from public.bookings b
     where b.id = r.booking_id and r.reason_text is not null
       and b.start_at < timezone('utc'::text, now()) - (p_older_than_days || ' days')::interval;
    -- Client card notes (20261228100000): a guest card whose phone is on no guest booking of its business any more.
    perform private.client_card_forget_lapsed_guests();
    return v_updated_count;
end;
$function$;

revoke all on function public.anonymize_old_bookings_pii(integer) from public, anon, authenticated;
grant execute on function public.anonymize_old_bookings_pii(integer) to service_role;

CREATE OR REPLACE FUNCTION public.create_confirmed_booking(p_request_id uuid, p_payload jsonb, p_guest_secret text, p_actor_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
declare
  v_user_id uuid := p_actor_id;
  v_guest boolean := p_guest_secret is not null;
  v_caller_hash text;
  v_payload_hash text;
  v_payload jsonb;
  v_receipt public.booking_creation_requests%rowtype;
  v_biz_id uuid;
  v_branch_id uuid;
  v_service_id uuid;
  v_staff_id uuid;
  v_start timestamptz;
  v_services jsonb;
  v_phone text;
  v_own_phone text;
  v_booking_id uuid;
  v_visitor text;
  v_note text;
  v_response jsonb;
  v_any boolean;
  v_service_ids uuid[];
  v_minutes integer;
  v_day date;
  v_other uuid;
begin
  if p_request_id is null or p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception using errcode = '22023', message = 'INVALID_BOOKING_REQUEST';
  end if;
  if v_guest and v_user_id is not null then
    raise exception using errcode = '22023', message = 'INVALID_BOOKING_REQUEST';
  end if;
  if v_guest then
    if p_guest_secret !~ '^[a-f0-9]{64}$' then
      raise exception using errcode = '22023', message = 'INVALID_BOOKING_REQUEST';
    end if;
    v_caller_hash := encode(sha256(convert_to('guest:' || p_guest_secret, 'UTF8')), 'hex');
  else
    if v_user_id is null then
      raise exception using errcode = '42501', message = 'BOOKING_AUTH_REQUIRED';
    end if;
    v_caller_hash := encode(sha256(convert_to('user:' || v_user_id::text, 'UTF8')), 'hex');
  end if;

  v_biz_id := (p_payload->>'biz_id')::uuid;
  v_branch_id := (p_payload->>'branch_id')::uuid;
  v_service_id := (p_payload->>'service_id')::uuid;
  v_staff_id := (p_payload->>'staff_id')::uuid;
  v_start := (p_payload->>'start_at')::timestamptz;
  v_services := nullif(p_payload->'services', 'null'::jsonb);
  if v_biz_id is null or v_staff_id is null or v_start is null or
     (v_guest and v_branch_id is null) or
     (v_services is not null and (jsonb_typeof(v_services) <> 'array' or jsonb_array_length(v_services) > 20)) then
    raise exception using errcode = '22023', message = 'INVALID_BOOKING_REQUEST';
  end if;
  -- 20261231730000: «Любой мастер». staff_id is the master the client was shown, not one they asked for.
  v_any := coalesce(p_payload->'any_staff' = 'true'::jsonb, false);
  if v_service_id is null then v_service_id := (v_services->0->>'service_id')::uuid; end if;
  if v_service_id is null then
    raise exception using errcode = '22023', message = 'INVALID_BOOKING_REQUEST';
  end if;
  -- 20261231380000: a signed-in client books for someone else. Guests give the visitor's name as their own.
  if not v_guest and nullif(p_payload->'visitor_name', 'null'::jsonb) is not null then
    v_visitor := btrim(regexp_replace(p_payload->>'visitor_name', '\s+', ' ', 'g'));
    if jsonb_typeof(p_payload->'visitor_name') <> 'string' or char_length(v_visitor) not between 1 and 60
       or v_visitor ~ '[[:cntrl:][:digit:]<>]' then
      raise exception using errcode = '22023', message = 'INVALID_BOOKING_REQUEST';
    end if;
  end if;
  -- 20261231760000: what the client asks of the salon with this visit.
  v_note := private.booking_client_note(p_payload->'client_note');
  -- Hash the effective command, not JSON property order, timestamp spelling,
  -- ignored extra fields, or caller-supplied identity fields.
  v_payload := jsonb_build_object(
    'biz_id', v_biz_id, 'branch_id', v_branch_id, 'service_id', v_service_id,
    'staff_id', case when not v_any then v_staff_id end, 'start_at', extract(epoch from v_start), 'services', v_services,
    'client_name', case when v_guest then trim(p_payload->>'client_name') end,
    'client_phone', case when v_guest then trim(p_payload->>'client_phone') end,
    'client_email', case when v_guest then trim(p_payload->>'client_email') end
  );
  -- Only when given: the hash of every other command stays as it was, so a replay across this migration still matches.
  if v_visitor is not null then v_payload := v_payload || jsonb_build_object('visitor_name', v_visitor); end if;
  if v_any then v_payload := v_payload || jsonb_build_object('any_staff', true); end if;
  v_payload_hash := encode(sha256(convert_to(v_payload::text, 'UTF8')), 'hex');

  insert into public.booking_creation_requests(request_id, caller_hash, payload_hash)
  values(p_request_id, v_caller_hash, v_payload_hash)
  on conflict(request_id) do nothing;
  select * into strict v_receipt from public.booking_creation_requests
    where request_id = p_request_id for update;
  if v_receipt.caller_hash <> v_caller_hash or v_receipt.payload_hash <> v_payload_hash then
    raise exception using errcode = 'P0001', message = 'BOOKING_REQUEST_CONFLICT';
  end if;
  if v_receipt.response is not null then
    -- The wish is not in the hash above, as the number is not: the same visit sent again after a lost answer is the same booking,
    -- and what the client left in the field is what the salon reads, nothing included.
    update public.bookings b set client_note = v_note
     where b.id = v_receipt.booking_id and b.status = 'confirmed' and b.start_at > now() and b.client_note is distinct from v_note;
    return v_receipt.response;
  end if;
  -- R25-09: public and client pages show approved businesses only; the command must refuse the rest
  -- too, so a direct API call or a page opened before the business was unpublished cannot book it.
  -- After the idempotency lookup, so a replay of a booking made while approved still answers.
  if not exists(select 1 from public.businesses where id = v_biz_id and coalesce(is_approved, false)) then
    raise exception using errcode = '22023', message = 'BUSINESS_NOT_BOOKABLE';
  end if;
  -- 20261201090000: no client or guest booking beyond the horizon; guests within their limits,
  -- counted under the phone and business locks before the staff lock.
  perform public.assert_booking_within_horizon(v_biz_id, v_start);
  if v_guest then
    v_phone := public.normalize_booking_phone(p_payload->>'client_phone');
    if v_phone is null then
      raise exception using errcode = '22023', message = 'INVALID_GUEST_PHONE';
    end if;
    perform public.assert_guest_booking_limits(v_biz_id, v_phone);
  else
    -- 20261231670000: the business can call everyone who booked. The number typed with this booking, else the one the
    -- account has. It is not in the hash above: the same request sent again without the number (the profile has it by
    -- then) or with it is the same booking, not another one.
    if nullif(p_payload->'client_phone', 'null'::jsonb) is not null then
      v_own_phone := public.normalize_booking_phone(p_payload->>'client_phone');
      if v_own_phone is null then
        raise exception using errcode = '22023', message = 'INVALID_CLIENT_PHONE';
      end if;
    end if;
    v_phone := coalesce(v_own_phone, private.client_contact_phone(v_user_id));
    if v_phone is null then
      raise exception using errcode = '22023', message = 'CLIENT_PHONE_REQUIRED';
    end if;
  end if;

  if v_branch_id is null then
    select id into v_branch_id from public.branches
      where biz_id = v_biz_id and is_active order by id limit 1;
    if not found then
      raise exception using errcode = 'P0001', message = 'NO_ACTIVE_BRANCH_FOR_BIZ';
    end if;
  end if;
  if not v_any then
    v_booking_id := private.client_booking_take(v_biz_id, v_branch_id, v_staff_id, v_start, v_service_id, v_services, v_user_id,
      p_payload->>'client_name', v_phone, p_payload->>'client_email', v_own_phone is not null);
  else
    begin
      v_booking_id := private.client_booking_take(v_biz_id, v_branch_id, v_staff_id, v_start, v_service_id, v_services, v_user_id,
        p_payload->>'client_name', v_phone, p_payload->>'client_email', v_own_phone is not null);
    exception when others then
      if not private.booking_master_refused(sqlstate, sqlerrm) then raise; end if;
    end;
    if v_booking_id is null then
      -- Somebody was faster: the others who are free at this very time, in the order of the list.
      v_day := (v_start at time zone private.walk_in_business_tz(v_biz_id))::date;
      v_service_ids := coalesce((select array_agg((s->>'service_id')::uuid) from jsonb_array_elements(v_services) s), array[v_service_id]);
      select sum(s.duration_min) into v_minutes from unnest(v_service_ids) wanted join public.services s on s.id = wanted;
      foreach v_other in array private.any_master_order(v_biz_id, v_branch_id, v_day, v_service_ids) loop
        continue when v_other = v_staff_id or not exists (
          select 1 from public.get_free_slots_complex_day_v1(v_biz_id, v_branch_id, v_other, v_day, v_minutes, 15, 2147483647) r
           where r.start_at = v_start);
        begin
          v_booking_id := private.client_booking_take(v_biz_id, v_branch_id, v_other, v_start, v_service_id, v_services, v_user_id,
            p_payload->>'client_name', v_phone, p_payload->>'client_email', v_own_phone is not null);
        exception when others then
          if not private.booking_master_refused(sqlstate, sqlerrm) then raise; end if;
        end;
        if v_booking_id is not null then
          v_staff_id := v_other;
          exit;
        end if;
      end loop;
      if v_booking_id is null then
        raise exception using errcode = 'P0001', message = 'time slot is already booked';
      end if;
    end if;
  end if;
  if v_guest then
    -- The public guest path is the only writer of source 'guest': what the guest limits count
    -- (business-created bookings without a client keep the default and are never counted).
    -- 20261231260000: and the language the guest booked in; anything else, or none, is «not known».
    update public.bookings set source = 'guest', client_note = v_note,
        client_locale = case when p_payload->>'client_locale' in ('ru', 'ky', 'en') then p_payload->>'client_locale' end
      where id = v_booking_id;
  else
    update public.bookings
       set client_phone = v_phone, client_name = coalesce(v_visitor, client_name), for_other = v_visitor is not null, client_note = v_note
     where id = v_booking_id;
  end if;
  perform public._confirm_created_booking(v_booking_id, v_user_id);
  -- 20261231290000: who booked. The caller is the client here, with an account or without one.
  perform private.booking_created_event(v_booking_id, v_user_id, 'client', true);
  perform public.enqueue_booking_notification(v_booking_id, 'confirm');
  v_response := jsonb_build_object('booking_id', v_booking_id, 'confirmed', true, 'staff_id', v_staff_id);
  update public.booking_creation_requests set booking_id = v_booking_id, response = v_response
    where request_id = p_request_id;
  return v_response;
end;
$function$;

revoke all on function public.create_confirmed_booking(uuid, jsonb, text, uuid) from public, anon, authenticated;
grant execute on function public.create_confirmed_booking(uuid, jsonb, text, uuid) to service_role;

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
                       -- 20261231760000: the client's wish, and what the visit costs by the price list as it is now: the sum over its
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
                    from (select s3.price_from, s3.price_to
                            from public.booking_services bs3 join public.services s3 on s3.id = bs3.service_id
                           where bs3.booking_id = b.id
                          union all
                          select sv.price_from, sv.price_to
                           where not exists (select 1 from public.booking_services bs4 where bs4.booking_id = b.id)) l
              ) price on true
        ), '[]'::jsonb))
      into v_result;

    return v_result;
end;
$function$;

revoke all on function public.dashboard_bookings_page(uuid, text, uuid, uuid, timestamptz, timestamptz, text, integer, integer) from public, anon;
grant execute on function public.dashboard_bookings_page(uuid, text, uuid, uuid, timestamptz, timestamptz, text, integer, integer) to authenticated, service_role;

commit;

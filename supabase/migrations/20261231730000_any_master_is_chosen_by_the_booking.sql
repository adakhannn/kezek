-- «Любой мастер»: the booking itself chooses the master.
--
-- The list of times names a master for each of them, and the client's page sent that name like a chosen one. Two consequences, both
-- reproduced on a local base on 24 December 2026:
--   * the answer to a booking was lost on the way (a phone between two networks), the list was read again and named another master for the
--     same time, the least booked one now. The second press was another request then, and the client had two visits;
--   * somebody took the named master a second earlier: the client was told that the time is taken while other masters were free at it.
--
-- public.create_confirmed_booking (body of 20261231670000) knows "any_staff": true. staff_id is then the master the client was shown:
-- tried first, and when they cannot take the client, the others who are free at that very time are, in the order of the list
-- (private.any_master_order, 20261231710000). The name is no part of the request then: the same request sent again with another one is the
-- same booking. The answer says who got the client (staff_id), whatever was asked.
-- Without the key everything is as it was, the hash of the request included: installed apps, the previous site, a chosen master.
--   private.client_booking_take      one master takes the client: the lock, the limit of the plan, the profile, the hold. The lines of the
--                                    previous body in their order;
--   private.booking_master_refused   the refusals that are about this master, so that another one may be asked.
--
-- One master is locked at a time: a try that failed gives its lock back with its savepoint, so two such clients never wait for each other.
--
-- ORDER: after 20261231710000, before the site. Run again later, it is followed by 20261231740000 (a newer private.client_booking_take: without
--   it a page that is open since before a master closed the shift could still book them).
-- Rollback: the previous site first (it sends no any_staff), then public.create_confirmed_booking of 20261231670000 and
--   drop function private.client_booking_take(uuid, uuid, uuid, timestamptz, uuid, jsonb, uuid, text, text, text, boolean);
--   drop function private.booking_master_refused(text, text);

begin;

set local lock_timeout = '5s';

create or replace function private.booking_master_refused(p_state text, p_message text)
returns boolean
language sql
immutable
set search_path to 'pg_catalog'
as $function$
    select p_state = '23P01' or p_message in ('time slot is already booked', 'SCHEDULE_SLOT_TAKEN', 'SCHEDULE_OUTSIDE_WORKING_HOURS',
        'STAFF_NOT_BOOKABLE_ONLINE', 'STAFF_DOES_NOT_PERFORM_SERVICE', 'staff not found or inactive');
$function$;
revoke all on function private.booking_master_refused(text, text) from public;

create or replace function private.client_booking_take(
    p_biz uuid, p_branch uuid, p_staff uuid, p_start timestamptz, p_service uuid, p_services jsonb,
    p_user uuid, p_guest_name text, p_phone text, p_guest_email text, p_typed boolean
)
returns uuid
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
begin
    -- Serialize different request keys for the same staff too. Existing writers
    -- perform their conflict check after this lock, including legacy schedules.
    perform id from public.staff where id = p_staff and biz_id = p_biz for update;
    if not found then
        raise exception using errcode = '22023', message = 'staff not found or inactive';
    end if;
    -- 20261205090000: a master over the plan's active-master limit takes no online bookings (the
    -- business's own managers still can book them, here and at the desk).
    if p_staff = any(private.online_hidden_staff(p_biz, p_user)) then
        raise exception using errcode = 'P0001', message = 'STAFF_NOT_BOOKABLE_ONLINE';
    end if;
    if p_user is null then
        if coalesce(jsonb_array_length(p_services), 0) > 1 then
            return public.hold_complex_slot_guest(p_biz, p_branch, p_staff, p_start, p_services, p_guest_name, p_phone, p_guest_email);
        end if;
        return public.hold_slot_guest(p_biz, p_branch, p_service, p_staff, p_start, p_guest_name, p_phone, p_guest_email);
    end if;
    -- 20261231670000: the profile keeps the number typed with this booking unless it has one that works; a new account gets its profile
    -- row now (a booking of several services needs it).
    if p_typed or not exists (select 1 from public.profiles where id = p_user) then
        insert into public.profiles as p (id, full_name, phone)
            select u.id, coalesce(u.raw_user_meta_data->>'full_name', u.email, 'Пользователь'), p_phone
              from auth.users u where u.id = p_user
            on conflict (id) do update set phone = excluded.phone where public.normalize_booking_phone(p.phone) is null;
    end if;
    if coalesce(jsonb_array_length(p_services), 0) > 0 then
        return public._hold_complex_slot_for_actor(p_biz, p_branch, p_staff, p_start, p_services, p_user);
    end if;
    return public._hold_slot_for_actor(p_biz, p_branch, p_service, p_staff, p_start, p_user);
end;
$function$;
revoke all on function private.client_booking_take(uuid, uuid, uuid, timestamptz, uuid, jsonb, uuid, text, text, text, boolean) from public;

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
  if v_receipt.response is not null then return v_receipt.response; end if;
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
    update public.bookings set source = 'guest',
        client_locale = case when p_payload->>'client_locale' in ('ru', 'ky', 'en') then p_payload->>'client_locale' end
      where id = v_booking_id;
  else
    update public.bookings
       set client_phone = v_phone, client_name = coalesce(v_visitor, client_name), for_other = v_visitor is not null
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

commit;

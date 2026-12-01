-- Guest booking limits and the booking horizon (security package 1, 1 Dec 2026).
--
-- A guest booking (no account, POST /api/quick-book-guest) needed only a name and any phone, and the
-- only time rule was «not in the past»: one script behind a few addresses could confirm every free
-- slot of a salon for months (slot squatting) under invented phones. The owner approved these limits;
-- they are enforced here, in the booking command, so no client and no other API path can skip them:
--
--   * GUEST_PHONE_BUSINESS_LIMIT: at most 2 future active guest bookings (a live hold, confirmed or
--     paid, start_at in the future) per phone in one business;
--   * GUEST_PHONE_DAILY_LIMIT: at most 3 guest bookings created per phone per calendar day, across
--     all businesses;
--   * GUEST_BUSINESS_DAILY_LIMIT: at most 50 guest bookings created per business per calendar day
--     (the API reports it to Sentry: a salon reaching it is most likely under attack);
--   * BOOKING_TOO_FAR_AHEAD: the visit's day may be at most booking_horizon_days() = 60 days after
--     today, for guest and client bookings and for a client reschedule. The website's date picker
--     already offers today .. today + 60 (BOOKING_HORIZON_DAYS in packages/core-domain), the app 30.
--     Bookings that the business itself creates (create_internal_booking_request: owner, manager,
--     staff in the dashboard or the staff app) are exempt on purpose: a salon may plan a regular
--     client months ahead, and those callers are authenticated members of the business.
--   * INVALID_GUEST_PHONE: the guest phone must be a plausible E.164 number (8..15 digits, no leading
--     zero; +996 numbers have exactly 9 digits after the country code). Other countries are allowed.
--
-- «Calendar day» is the day in the booked business's time zone (businesses.tz, NULL = Asia/Bishkek,
-- the rule of ARCH-11), for both daily counters; every Kezek business is in Kyrgyzstan today.
-- «Created» counts every guest booking row created that day whatever its status now, so cancelling
-- does not return the allowance. Phones are compared in their normalised E.164 form
-- (normalize_booking_phone), so «0555 12-34-56», «996555123456» and «+996555123456» are one phone.
--
-- Which rows are «guest bookings»: only those made by the public guest path, create_confirmed_booking
-- with a guest proof (website quick-book-guest and app guest booking, single or complex). That command
-- now marks its booking with bookings.source = 'guest' in the same transaction, and the counters and
-- their indexes read source = 'guest' only. client_id IS NULL alone is not enough: bookings the
-- business enters for walk-ins and clients without an account (create_internal_booking_request:
-- reception desk, staff app, dashboard) have no client either, and must neither be limited nor eat a
-- client's or a salon's online allowance. bookings.source existed with default 'web', has no check
-- constraint and no reader in SQL, web or app, so the marker needs no new column; every existing row
-- is 'web', so counting starts clean after this migration.
--
-- Concurrency: the counters are read under transaction advisory locks on the phone and on the
-- business, taken after the idempotency receipt and before the staff row lock that already prevents
-- double booking. Every guest booking takes them in the same order (phone, business, staff), so
-- parallel requests with one phone or for one business are serialised and cannot both pass a count;
-- a replay of a committed request answers from its receipt before any limit is consulted.
--
-- create_confirmed_booking is the definition of 20261125110100 with these checks added and the
-- normalised phone passed to the guest hold; reschedule_booking_request is the definition of
-- 20261125150100 with the horizon added. Default privileges are closed (20261119030000): every ACL is
-- stated here.
begin;

-- One number for every booking path; the website and the app read BOOKING_HORIZON_DAYS (60) for their
-- date pickers.
create function public.booking_horizon_days() returns integer
language sql immutable parallel safe set search_path = pg_catalog, pg_temp
as $$ select 60 $$;
revoke all on function public.booking_horizon_days() from public, anon, authenticated;
grant execute on function public.booking_horizon_days() to service_role;
comment on function public.booking_horizon_days() is
 'How many days ahead a client or guest may book: the visit''s day in the business time zone is at most today + this. Bookings created by the business are exempt.';

create function public.assert_booking_within_horizon(p_biz_id uuid, p_start timestamptz) returns void
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_tz text;
begin
  select coalesce(nullif(tz, ''), 'Asia/Bishkek') into v_tz from public.businesses where id = p_biz_id;
  v_tz := coalesce(v_tz, 'Asia/Bishkek');
  if (p_start at time zone v_tz)::date > (now() at time zone v_tz)::date + public.booking_horizon_days() then
    raise exception using errcode = '22023', message = 'BOOKING_TOO_FAR_AHEAD';
  end if;
end;
$$;
revoke all on function public.assert_booking_within_horizon(uuid, timestamptz) from public, anon, authenticated, service_role;
comment on function public.assert_booking_within_horizon(uuid, timestamptz) is
 'Raises BOOKING_TOO_FAR_AHEAD when the visit''s day (business time zone) is after today + booking_horizon_days(). Called by the client and guest booking commands only.';

-- E.164 for counting and storing guest phones; NULL for anything implausible. Immutable, so the
-- guest counter index below can use it. Local Kyrgyz forms are accepted for rows written before the
-- API required E.164: 0XXXXXXXXX and XXXXXXXXX (9 digits) become +996XXXXXXXXX.
create function public.normalize_booking_phone(p_phone text) returns text
language plpgsql immutable parallel safe set search_path = pg_catalog, pg_temp
as $$
declare
  v_raw text := btrim(coalesce(p_phone, ''));
  v_digits text := regexp_replace(v_raw, '[^0-9]', '', 'g');
begin
  if v_digits = '' or v_raw ~ '[A-Za-z]' then return null; end if;
  if left(v_raw, 1) <> '+' then
    if left(v_digits, 2) = '00' then
      v_digits := substr(v_digits, 3);
    elsif length(v_digits) = 10 and left(v_digits, 1) = '0' then
      v_digits := '996' || substr(v_digits, 2);
    elsif length(v_digits) = 9 then
      v_digits := '996' || v_digits;
    end if;
  end if;
  if length(v_digits) not between 8 and 15 or left(v_digits, 1) = '0' then return null; end if;
  if left(v_digits, 3) = '996' and length(v_digits) <> 12 then return null; end if;
  return '+' || v_digits;
end;
$$;
revoke all on function public.normalize_booking_phone(text) from public, anon, authenticated;
grant execute on function public.normalize_booking_phone(text) to service_role;
comment on function public.normalize_booking_phone(text) is
 'Normalised E.164 form of a booking phone (+996 numbers: exactly 9 national digits), or NULL when implausible.';

-- The counters read public guest rows only (source 'guest', no client): by phone and day, by
-- business and day.
create index bookings_guest_phone_created_at_idx
  on public.bookings (public.normalize_booking_phone(client_phone), created_at)
  where client_id is null and source = 'guest';
create index bookings_guest_biz_created_at_idx
  on public.bookings (biz_id, created_at)
  where client_id is null and source = 'guest';

create function public.assert_guest_booking_limits(p_biz_id uuid, p_phone text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_tz text;
  v_day_start timestamptz;
begin
  if p_phone is null or p_phone <> public.normalize_booking_phone(p_phone) then
    raise exception using errcode = '22023', message = 'INVALID_GUEST_PHONE';
  end if;
  -- Phone before business: the one lock order of every guest booking (see the header).
  perform pg_advisory_xact_lock(hashtextextended('kezek:guest-booking:phone:' || p_phone, 0));
  perform pg_advisory_xact_lock(hashtextextended('kezek:guest-booking:biz:' || p_biz_id::text, 0));

  select coalesce(nullif(tz, ''), 'Asia/Bishkek') into v_tz from public.businesses where id = p_biz_id;
  v_tz := coalesce(v_tz, 'Asia/Bishkek');
  v_day_start := date_trunc('day', now() at time zone v_tz) at time zone v_tz;

  if (select count(*) from public.bookings b
      where b.biz_id = p_biz_id and b.client_id is null and b.source = 'guest'
        and public.normalize_booking_phone(b.client_phone) = p_phone
        and b.start_at > now()
        and (b.status in ('confirmed', 'paid') or (b.status = 'hold' and b.expires_at > now()))) >= 2 then
    raise exception using errcode = 'P0001', message = 'GUEST_PHONE_BUSINESS_LIMIT';
  end if;
  if (select count(*) from public.bookings b
      where b.client_id is null and b.source = 'guest'
        and public.normalize_booking_phone(b.client_phone) = p_phone
        and b.created_at >= v_day_start) >= 3 then
    raise exception using errcode = 'P0001', message = 'GUEST_PHONE_DAILY_LIMIT';
  end if;
  if (select count(*) from public.bookings b
      where b.biz_id = p_biz_id and b.client_id is null and b.source = 'guest'
        and b.created_at >= v_day_start) >= 50 then
    raise exception using errcode = 'P0001', message = 'GUEST_BUSINESS_DAILY_LIMIT';
  end if;
end;
$$;
revoke all on function public.assert_guest_booking_limits(uuid, text) from public, anon, authenticated, service_role;
comment on function public.assert_guest_booking_limits(uuid, text) is
 'Public guest booking limits (rows with source guest) under phone and business advisory locks: 2 future active bookings per phone per business, 3 created per phone per day, 50 created per business per day (business time zone). Called by create_confirmed_booking only.';

create or replace function public.create_confirmed_booking(
  p_request_id uuid,
  p_payload jsonb,
  p_guest_secret text,
  p_actor_id uuid
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp set lock_timeout = '5s'
as $$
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
  v_booking_id uuid;
  v_response jsonb;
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
  if v_service_id is null then v_service_id := (v_services->0->>'service_id')::uuid; end if;
  if v_service_id is null then
    raise exception using errcode = '22023', message = 'INVALID_BOOKING_REQUEST';
  end if;
  -- Hash the effective command, not JSON property order, timestamp spelling,
  -- ignored extra fields, or caller-supplied identity fields.
  v_payload := jsonb_build_object(
    'biz_id', v_biz_id, 'branch_id', v_branch_id, 'service_id', v_service_id,
    'staff_id', v_staff_id, 'start_at', extract(epoch from v_start), 'services', v_services,
    'client_name', case when v_guest then trim(p_payload->>'client_name') end,
    'client_phone', case when v_guest then trim(p_payload->>'client_phone') end,
    'client_email', case when v_guest then trim(p_payload->>'client_email') end
  );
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
  end if;

  if v_branch_id is null then
    select id into v_branch_id from public.branches
      where biz_id = v_biz_id and is_active order by id limit 1;
    if not found then
      raise exception using errcode = 'P0001', message = 'NO_ACTIVE_BRANCH_FOR_BIZ';
    end if;
  end if;
  -- Serialize different request keys for the same staff too. Existing writers
  -- perform their conflict check after this lock, including legacy schedules.
  perform id from public.staff where id = v_staff_id and biz_id = v_biz_id for update;
  if not found then
    raise exception using errcode = '22023', message = 'staff not found or inactive';
  end if;
  if v_guest then
    if coalesce(jsonb_array_length(v_services), 0) > 1 then
      v_booking_id := public.hold_complex_slot_guest(v_biz_id, v_branch_id, v_staff_id, v_start,
        v_services, p_payload->>'client_name', v_phone, p_payload->>'client_email');
    else
      v_booking_id := public.hold_slot_guest(v_biz_id, v_branch_id, v_service_id, v_staff_id, v_start,
        p_payload->>'client_name', v_phone, p_payload->>'client_email');
    end if;
    -- The public guest path is the only writer of source 'guest': what the guest limits count
    -- (business-created bookings without a client keep the default and are never counted).
    update public.bookings set source = 'guest' where id = v_booking_id;
  else
    if coalesce(jsonb_array_length(v_services), 0) > 0 then
      v_booking_id := public._hold_complex_slot_for_actor(v_biz_id, v_branch_id, v_staff_id, v_start, v_services, v_user_id);
    else
      v_booking_id := public._hold_slot_for_actor(v_biz_id, v_branch_id, v_service_id, v_staff_id, v_start, v_user_id);
    end if;
  end if;
  perform public._confirm_created_booking(v_booking_id, v_user_id);
  perform public.enqueue_booking_notification(v_booking_id, 'confirm');
  v_response := jsonb_build_object('booking_id', v_booking_id, 'confirmed', true);
  update public.booking_creation_requests set booking_id = v_booking_id, response = v_response
    where request_id = p_request_id;
  return v_response;
end;
$$;
revoke all on function public.create_confirmed_booking(uuid,jsonb,text,uuid) from public,anon,authenticated;
grant execute on function public.create_confirmed_booking(uuid,jsonb,text,uuid) to service_role;
comment on function public.create_confirmed_booking(uuid,jsonb,text,uuid) is
 'Service-only atomic booking command. Actor is supplied by the authenticated HTTP boundary; guest proof and actor are mutually exclusive. Direct browser RPC is forbidden. Enforces the booking horizon and the guest limits (20261201090000).';

create or replace function public.reschedule_booking_request(
  p_request_id uuid,
  p_booking_id uuid,
  p_new_start timestamptz,
  p_actor_id uuid
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp set lock_timeout = '5s'
as $$
declare
  v_caller_hash text;
  v_payload_hash text;
  v_receipt public.booking_creation_requests%rowtype;
  v_booking public.bookings;
  v_locked public.bookings;
  v_duration interval;
  v_end timestamptz;
  v_service_id uuid;
  v_response jsonb;
begin
  if p_actor_id is null then
    raise exception using errcode = '42501', message = 'BOOKING_AUTH_REQUIRED';
  end if;
  if p_request_id is null or p_booking_id is null or p_new_start is null or not isfinite(p_new_start) then
    raise exception using errcode = '22023', message = 'INVALID_RESCHEDULE_REQUEST';
  end if;

  v_caller_hash := encode(sha256(convert_to('reschedule:' || p_actor_id::text, 'UTF8')), 'hex');
  v_payload_hash := encode(sha256(convert_to(jsonb_build_object('kind', 'reschedule',
    'booking_id', p_booking_id, 'start_at', extract(epoch from p_new_start))::text, 'UTF8')), 'hex');
  insert into public.booking_creation_requests(request_id, caller_hash, payload_hash)
  values(p_request_id, v_caller_hash, v_payload_hash)
  on conflict(request_id) do nothing;
  select * into strict v_receipt from public.booking_creation_requests
    where request_id = p_request_id for update;
  if v_receipt.caller_hash <> v_caller_hash or v_receipt.payload_hash <> v_payload_hash then
    raise exception using errcode = 'P0001', message = 'BOOKING_REQUEST_CONFLICT';
  end if;
  -- A replay answers what the first call did, even after the booking changed again.
  if v_receipt.response is not null then return v_receipt.response; end if;

  select * into v_booking from public.bookings where id = p_booking_id;
  if not found then raise exception using errcode = 'P0002', message = 'BOOKING_NOT_FOUND'; end if;
  if v_booking.client_id is distinct from p_actor_id then
    raise exception using errcode = '42501', message = 'BOOKING_FORBIDDEN';
  end if;
  -- Staff before booking: the lock order of every booking and finance command.
  perform id from public.staff where id = v_booking.staff_id for update;
  select * into v_locked from public.bookings where id = p_booking_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'BOOKING_NOT_FOUND'; end if;
  if row(v_locked.client_id, v_locked.biz_id, v_locked.branch_id, v_locked.staff_id)
    is distinct from row(v_booking.client_id, v_booking.biz_id, v_booking.branch_id, v_booking.staff_id) then
    raise exception using errcode = '40001', message = 'BOOKING_CHANGED';
  end if;

  if v_locked.status = 'paid' or v_locked.promotion_applied is not null
    or v_locked.subscription_applied is not null
    or exists(select 1 from public.staff_shift_items i where i.booking_id = p_booking_id) then
    raise exception using errcode = 'P0001', message = 'BOOKING_FINANCIAL_REVERSAL_REQUIRED';
  end if;
  if v_locked.status <> 'confirmed' then
    raise exception using errcode = 'P0001', message = 'BOOKING_STATUS_NOT_RESCHEDULABLE';
  end if;
  if v_locked.start_at <= now() then
    raise exception using errcode = 'P0001', message = 'BOOKING_ALREADY_STARTED';
  end if;

  if not exists(select 1 from public.businesses where id = v_locked.biz_id and coalesce(is_approved, false)) then
    raise exception using errcode = '22023', message = 'BUSINESS_NOT_BOOKABLE';
  end if;
  if not exists(select 1 from public.branches where id = v_locked.branch_id and biz_id = v_locked.biz_id and is_active) then
    raise exception using errcode = '22023', message = 'branch not found or inactive';
  end if;
  if not exists(select 1 from public.staff where id = v_locked.staff_id and biz_id = v_locked.biz_id and is_active) then
    raise exception using errcode = '22023', message = 'staff not found or inactive';
  end if;
  -- The services of the visit: booking_services for a complex visit, else the booking's service.
  for v_service_id in
    select bs.service_id from public.booking_services bs where bs.booking_id = p_booking_id
    union
    select v_locked.service_id where not exists(select 1 from public.booking_services bs where bs.booking_id = p_booking_id)
  loop
    if not exists(select 1 from public.services s where s.id = v_service_id and s.biz_id = v_locked.biz_id
        and s.branch_id = v_locked.branch_id and s.active) then
      raise exception using errcode = '22023', message = 'service not found or inactive';
    end if;
    if not public._staff_performs_service(v_locked.staff_id, v_service_id, v_locked.branch_id) then
      raise exception using errcode = '22023', message = 'STAFF_DOES_NOT_PERFORM_SERVICE';
    end if;
  end loop;

  if p_new_start <= now() then
    raise exception using errcode = '22023', message = 'SLOT_IN_PAST';
  end if;
  -- 20261201090000: a client cannot move a visit beyond the horizon of a new booking.
  perform public.assert_booking_within_horizon(v_locked.biz_id, p_new_start);
  if p_new_start = v_locked.start_at then
    raise exception using errcode = '22023', message = 'RESCHEDULE_SAME_TIME';
  end if;
  v_duration := v_locked.end_at - v_locked.start_at;
  v_end := p_new_start + v_duration;
  if not public.schedule_contains_booking(v_locked.staff_id, v_locked.branch_id, p_new_start, v_end) then
    raise exception using errcode = '22023', message = 'SCHEDULE_OUTSIDE_WORKING_HOURS';
  end if;
  if exists(select 1 from public.bookings b
      where b.staff_id = v_locked.staff_id and b.id <> p_booking_id
        and (b.status in ('confirmed', 'paid') or (b.status = 'hold' and b.expires_at > now()))
        and tstzrange(b.start_at, b.end_at, '[)') && tstzrange(p_new_start, v_end, '[)')) then
    raise exception 'time slot is already booked';
  end if;

  update public.bookings set start_at = p_new_start, end_at = v_end where id = p_booking_id;
  perform public.enqueue_booking_notification(p_booking_id, 'confirm');

  v_response := jsonb_build_object('booking_id', p_booking_id, 'rescheduled', true,
    'start_at', p_new_start, 'end_at', v_end);
  update public.booking_creation_requests set booking_id = p_booking_id, response = v_response
    where request_id = p_request_id;
  return v_response;
end;
$$;
revoke all on function public.reschedule_booking_request(uuid,uuid,timestamptz,uuid) from public,anon,authenticated;
grant execute on function public.reschedule_booking_request(uuid,uuid,timestamptz,uuid) to service_role;
comment on function public.reschedule_booking_request(uuid,uuid,timestamptz,uuid) is
 'Service-only client reschedule command. Actor is supplied by the authenticated HTTP boundary; same booking, staff, branch and services, new start. Direct browser RPC is forbidden. The new start obeys the booking horizon (20261201090000).';

commit;

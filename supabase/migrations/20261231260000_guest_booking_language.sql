-- The language a guest booked in (B-005). A guest has no account, so no profiles.preferred_locale: every message that
-- reaches one (docs: apps/web/src/lib/notifications/README.md) was in Russian whatever language they booked in.
--
-- 1. public.bookings.client_locale: ru, ky or en; null = not known, and the message stays in Russian. Only guest bookings
--    have it: an account's language is its profile's.
-- 2. public.create_confirmed_booking (body of 20261205090100, one statement changed): the guest path stores
--    p_payload->>'client_locale' next to source = 'guest'. The field is not part of the payload hash, so a retry of the same
--    request after a language switch is still the same request and returns its receipt. The signed-in path ignores it.
--
-- ORDER: any, the site works on both sides. The new site on the old database: the command ignores the extra field and the
-- worker reads «no such column» as «not known». The old site on the new database: it sends no language, the column is null.
-- Old app builds never create guest bookings. Bookings made before the new site stay «not known».
--
-- Locks, until commit: ACCESS EXCLUSIVE on bookings (a nullable column without a default: no rewrite; its check reads the
-- table once). lock_timeout 800 ms: the file gives up first, changes nothing and may be run again. No data is changed.
--
-- Rollback (the site may stay: see «ORDER»; the languages stored so far are lost). Run the function FIRST:
--   re-run create_confirmed_booking from 20261205090100 (with its revoke and grant);
--   alter table public.bookings drop column client_locale;
begin;
-- Below deadlock_timeout (1 s): see «Locks» above.
set local lock_timeout = '800ms';

alter table public.bookings add column client_locale text
    constraint bookings_client_locale_check check (client_locale in ('ru', 'ky', 'en'));
comment on column public.bookings.client_locale is
    'Language a guest without an account booked in (ru, ky, en): the language of messages to them. Null = not known (Russian), and for every booking with client_id. 20261231260000.';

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
  -- 20261205090000: a master over the plan's active-master limit takes no online bookings (the
  -- business's own managers still can book them, here and at the desk).
  if v_staff_id = any(private.online_hidden_staff(v_biz_id, v_user_id)) then
    raise exception using errcode = 'P0001', message = 'STAFF_NOT_BOOKABLE_ONLINE';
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
    -- 20261231260000: and the language the guest booked in; anything else, or none, is «not known».
    update public.bookings set source = 'guest',
        client_locale = case when p_payload->>'client_locale' in ('ru', 'ky', 'en') then p_payload->>'client_locale' end
      where id = v_booking_id;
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
$function$
;

revoke all on function public.create_confirmed_booking(uuid,jsonb,text,uuid) from public, anon, authenticated;
grant execute on function public.create_confirmed_booking(uuid,jsonb,text,uuid) to service_role;

commit;

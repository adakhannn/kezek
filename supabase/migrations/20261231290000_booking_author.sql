-- Who made a new booking (step 1 of docs/design/ADMIN_AND_RECEPTION.md). Until now the history said when, never who.
--
-- 1. public.booking_events: one more kind, 'created'. private.booking_created_event is its one writer, called by the three commands that
--    make a booking, in their own transaction:
--      create_confirmed_booking (body of 20261231260000 + one call): the client, signed in or a guest without an account;
--      create_internal_booking_request (body of 20261110133000 + one call): the person of the team;
--      walk_in_join (body of 20261214090000 + one call): the client who joined, or whoever added the ticket at the desk.
--    The role is the one the person had at that moment. A repeat of a request makes no booking, so it writes nothing.
-- 2. public.booking_history (body of 20261231220000): the author is the separate field 'created_by' {actor_role, actor_name, via}, and the list
--    'events' leaves the new kind out, so an installed app gets no event it does not know. A client has no name here, as everywhere in the history.
--
-- Bookings made before this file have no such row: 'created_by' is null and the history says only when. No backfill: the request receipts
-- keep a hash of the author, which is not a record of one.
-- The author's id goes with their account (on delete set null, 20261231160000); the role stays.
--
-- ORDER: any. The live site ignores the new field; the new site on the old database reads its absence as «not known».
-- Grants: create or replace keeps the owner and the grants; they are repeated below. The new function is for its definer callers only.
-- Locks, until commit: ACCESS EXCLUSIVE on booking_events (the check is scanned: one row for every change since 16 December 2026). A booking
-- command waits for the commit, milliseconds. lock_timeout 800 ms (supabase/APPLY_MIGRATIONS.md): if busy, the file rolls back whole, run it again.
--
-- Rollback (the site may stay). Functions first:
--   re-run create_confirmed_booking of 20261231260000, create_internal_booking_request of 20261110133000 (as create or replace), walk_in_join of
--     20261214090000 and booking_history of 20261231220000, each with its grants;
--   drop function private.booking_created_event(uuid, uuid, text, boolean);
--   delete from public.booking_events where kind = 'created';
--   alter table public.booking_events drop constraint booking_events_kind_check, add constraint booking_events_kind_check with the list of 20261231200000;
--   then supabase migration repair --status reverted 20261231290000. The authors stored so far are lost.
--   To stop writing without a rollback: replace the body of private.booking_created_event with «select null::void».
--
-- Probe after applying: scripts/sql/probe-booking-author.sql (synthetic rows only, always rolled back).
begin;
set local lock_timeout = '800ms'; -- below deadlock_timeout: the migration gives way first, not a user's command
set local statement_timeout = '30s';

-- --------------------------------------------------------------- 1. the event and its writer
alter table public.booking_events drop constraint booking_events_kind_check;
alter table public.booking_events add constraint booking_events_kind_check
    check (kind in ('created', 'confirmed', 'restored', 'attended', 'no_show', 'cancelled', 'moved', 'staff_changed',
                    'cancel_requested', 'cancel_declined', 'cancel_withdrawn'));

create function private.booking_created_event(p_booking_id uuid, p_actor uuid, p_via text, p_by_client boolean) returns void
language sql security definer set search_path = pg_catalog, public
as $$
    insert into public.booking_events (biz_id, booking_id, kind, actor_id, actor_role, via, old_status, new_status, notification_revision)
    select b.biz_id, b.id, 'created', (select u.id from auth.users u where u.id = p_actor),
           case when p_by_client then 'client' else private.booking_actor_role(p_actor, b.biz_id, b.branch_id, null) end,
           p_via, b.status::text, b.status::text, b.notification_revision
      from public.bookings b where b.id = p_booking_id;
$$;
comment on function private.booking_created_event(uuid, uuid, text, boolean) is
    'Who made a booking, as the event ''created''. Called by the commands that make one; read through booking_history. 20261231290000.';
revoke all on function private.booking_created_event(uuid, uuid, text, boolean) from public, anon, authenticated, service_role;

-- --------------------------------------------------------------- 2. the commands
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
  -- 20261231290000: who booked. The caller is the client here, with an account or without one.
  perform private.booking_created_event(v_booking_id, v_user_id, 'client', true);
  perform public.enqueue_booking_notification(v_booking_id, 'confirm');
  v_response := jsonb_build_object('booking_id', v_booking_id, 'confirmed', true);
  update public.booking_creation_requests set booking_id = v_booking_id, response = v_response
    where request_id = p_request_id;
  return v_response;
end;
$function$
;

create or replace function public.create_internal_booking_request(p_request_id uuid,p_payload jsonb,p_actor_id uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp set lock_timeout='5s' as $$
declare
  v_biz uuid; v_branch uuid; v_staff uuid; v_service uuid; v_client uuid; v_start timestamptz;
  v_mode text; v_minutes integer; v_services jsonb; v_payload jsonb;
  v_caller_hash text; v_payload_hash text; v_receipt public.booking_creation_requests;
  v_booking uuid; v_response jsonb;
begin
  if p_actor_id is null then raise exception using errcode='42501',message='BOOKING_AUTH_REQUIRED'; end if;
  if p_request_id is null or p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>32768 then
    raise exception using errcode='22023',message='INVALID_BOOKING_REQUEST';
  end if;
  v_biz:=(p_payload->>'biz_id')::uuid;v_branch:=(p_payload->>'branch_id')::uuid;v_staff:=(p_payload->>'staff_id')::uuid;
  v_client:=(p_payload->>'client_id')::uuid;v_start:=(p_payload->>'start_at')::timestamptz;v_mode:=p_payload->>'mode';
  if v_biz is null or v_branch is null or v_staff is null or v_start is null or not isfinite(v_start)
    or v_mode is null or v_mode not in ('simple','complex') then
    raise exception using errcode='22023',message='INVALID_BOOKING_REQUEST';
  end if;
  if not public._internal_booking_actor_allowed(p_actor_id,v_biz,v_branch,v_staff) then
    raise exception using errcode='42501',message='BOOKING_FORBIDDEN';
  end if;
  if length(coalesce(p_payload->>'client_name',''))>100 or length(coalesce(p_payload->>'client_phone',''))>32
    or length(coalesce(p_payload->>'client_email',''))>254 then raise exception 'INVALID_BOOKING_REQUEST'; end if;
  if v_mode='simple' then
    v_service:=(p_payload->>'service_id')::uuid;v_minutes:=(p_payload->>'duration_min')::integer;
    if v_service is null or v_minutes is null or v_minutes not between 1 and 1440 then raise exception 'INVALID_BOOKING_REQUEST'; end if;
  else
    v_services:=p_payload->'services';
    if v_services is null or jsonb_typeof(v_services)<>'array' or jsonb_array_length(v_services) not between 1 and 20 then raise exception 'INVALID_BOOKING_REQUEST'; end if;
    select jsonb_agg(jsonb_build_object('service_id',(s.value->>'service_id')::uuid,'duration_min',(s.value->>'duration_min')::integer,
      'order_index',coalesce((s.value->>'order_index')::integer,s.ordinality::integer-1)) order by s.ordinality)
      into v_services from jsonb_array_elements(v_services) with ordinality s;
  end if;
  v_payload:=jsonb_build_object('kind','internal','mode',v_mode,'biz_id',v_biz,'branch_id',v_branch,'staff_id',v_staff,
    'start_at',extract(epoch from v_start),'service_id',v_service,'duration_min',v_minutes,'services',v_services,'client_id',v_client,
    'client_name',nullif(trim(p_payload->>'client_name'),''),'client_phone',nullif(trim(p_payload->>'client_phone'),''),'client_email',nullif(trim(p_payload->>'client_email'),''));
  v_caller_hash:=encode(sha256(convert_to('internal:'||p_actor_id::text,'UTF8')),'hex');
  v_payload_hash:=encode(sha256(convert_to(v_payload::text,'UTF8')),'hex');
  insert into public.booking_creation_requests(request_id,caller_hash,payload_hash) values(p_request_id,v_caller_hash,v_payload_hash)
    on conflict(request_id) do nothing;
  select * into strict v_receipt from public.booking_creation_requests where request_id=p_request_id for update;
  if v_receipt.caller_hash<>v_caller_hash or v_receipt.payload_hash<>v_payload_hash then raise exception 'BOOKING_REQUEST_CONFLICT'; end if;
  if v_receipt.response is not null then return v_receipt.response; end if;
  -- The checked legacy implementation owns entity/schedule/overlap validation
  -- and staff locking. Only its owner may call it after this migration.
  if v_mode='simple' then
    v_booking:=public.create_internal_booking(v_biz,v_branch,v_service,v_staff,v_start,v_minutes,v_client,
      v_payload->>'client_name',v_payload->>'client_phone');
  else
    v_booking:=public.create_internal_complex_booking(v_biz,v_branch,v_staff,v_start,v_services,v_client,
      v_payload->>'client_name',v_payload->>'client_phone',v_payload->>'client_email');
  end if;
  -- 20261231290000: who of the team booked.
  perform private.booking_created_event(v_booking,p_actor_id,'cabinet',false);
  v_response:=jsonb_build_object('booking_id',v_booking,'confirmed',true);
  update public.booking_creation_requests set booking_id=v_booking,response=v_response where request_id=p_request_id;
  return v_response;
end;
$$;

create or replace function public.walk_in_join(p_request_id uuid, p_payload jsonb, p_actor uuid, p_origin text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_as text := case when p_origin in ('client_app', 'client_web') then 'client' else p_origin end;
    v_existing public.walk_in_queue_entries;
    v_biz public.businesses;
    v_biz_id uuid;
    v_branch uuid;
    v_staff uuid;
    v_service_ids uuid[];
    v_services jsonb;
    v_client uuid;
    v_name text;
    v_phone text;
    v_email text;
    v_phone_e164 text;
    v_hash text;
    v_day date;
    v_candidates uuid[];
    v_options jsonb;
    v_best jsonb;
    v_reason text;
    v_start timestamptz;
    v_minutes integer;
    v_booking uuid;
    v_entry uuid;
    v_lat double precision;
    v_lon double precision;
    v_accuracy double precision;
    v_branch_lat double precision;
    v_branch_lon double precision;
    v_distance double precision;
begin
    if p_request_id is null or p_actor is null or p_payload is null or jsonb_typeof(p_payload) <> 'object'
        or octet_length(p_payload::text) > 8192 or p_origin is null or v_as not in ('client', 'reception', 'staff') then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
    end if;
    begin
        v_biz_id := (p_payload->>'biz_id')::uuid;
        v_branch := (p_payload->>'branch_id')::uuid;
        v_staff := nullif(p_payload->>'staff_id', '')::uuid;
        if jsonb_typeof(p_payload->'service_ids') <> 'array' then raise exception 'INVALID_WALK_IN_REQUEST'; end if;
        select array_agg(x::uuid order by o) into v_service_ids from jsonb_array_elements_text(p_payload->'service_ids') with ordinality s(x, o);
        if v_as <> 'client' then
            v_client := nullif(p_payload->>'client_id', '')::uuid;
            v_name := nullif(btrim(p_payload->>'client_name'), '');
            v_phone := nullif(btrim(p_payload->>'client_phone'), '');
            v_email := nullif(btrim(p_payload->>'client_email'), '');
        else
            v_lat := (p_payload->>'lat')::double precision;
            v_lon := (p_payload->>'lon')::double precision;
            v_accuracy := (p_payload->>'accuracy_m')::double precision;
        end if;
    exception when others then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
    end;
    v_hash := private.walk_in_request_hash(p_origin, p_payload, case when v_as = 'client' then p_actor else v_client end);

    -- One request at a time per key; a repeat answers what the first one did, another request is refused.
    perform pg_advisory_xact_lock(hashtextextended('walk_in_join:' || p_request_id::text, 0));
    select * into v_existing from public.walk_in_queue_entries where request_id = p_request_id;
    if found then
        if v_existing.created_by is distinct from p_actor
            or (v_existing.request_hash is not null and v_existing.request_hash is distinct from v_hash) then
            raise exception using errcode = 'P0001', message = 'WALK_IN_REQUEST_CONFLICT';
        end if;
        return jsonb_build_object('entry', private.walk_in_entry_view(v_existing.id, v_as = 'client'), 'replayed', true);
    end if;

    if v_biz_id is null or v_branch is null or (v_as = 'staff' and v_staff is null)
        or length(coalesce(v_name, '')) > 100 or length(coalesce(v_phone, '')) > 32 or length(coalesce(v_email, '')) > 254 then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
    end if;
    if not exists (select 1 from public.branches br where br.id = v_branch and br.biz_id = v_biz_id and br.is_active is true) then
        raise exception using errcode = 'P0002', message = 'WALK_IN_NOT_FOUND';
    end if;
    if v_as = 'client' then
        v_client := p_actor;
    else
        perform private.walk_in_assert_actor(v_biz_id, v_branch, v_staff, p_actor, v_as);
        v_phone_e164 := public.normalize_booking_phone(v_phone);
        if v_client is not null then
            -- Only a client of this business, or the account whose confirmed contact was typed at the desk.
            if not exists (select 1 from public.bookings b where b.biz_id = v_biz_id and b.client_id = v_client)
               and not exists (select 1 from public.find_accounts_by_contact(v_email, ltrim(v_phone_e164, '+')) f
                                where f.id = v_client and (v_email is not null or v_phone_e164 is not null)) then
                raise exception using errcode = '22023', message = 'WALK_IN_CLIENT_UNKNOWN';
            end if;
            v_name := null;
            v_phone := null;
            v_phone_e164 := null;
        end if;
    end if;
    select * into v_biz from public.businesses where id = v_biz_id;
    if v_biz.is_approved is not true or v_biz.walk_in_queue_mode = 'off' or (v_as = 'client' and v_biz.walk_in_queue_mode <> 'clients') then
        raise exception using errcode = 'P0001', message = 'WALK_IN_DISABLED';
    end if;
    v_services := private.walk_in_services(v_biz_id, v_branch, v_service_ids);
    v_day := private.walk_in_business_day(v_biz_id);

    if v_as = 'client' then
        -- Near the branch (the formula and accuracy allowance of opening a shift, 20261208090000).
        select br.lat, br.lon into v_branch_lat, v_branch_lon from public.branches br where br.id = v_branch;
        if v_biz.walk_in_join_radius_m is not null and v_branch_lat is not null and v_branch_lon is not null then
            if v_lat is null or v_lon is null or v_lat not between -90 and 90 or v_lon not between -180 and 180 then
                raise exception using errcode = 'P0001', message = 'WALK_IN_LOCATION_REQUIRED';
            end if;
            if v_accuracy is not null and (v_accuracy < 0 or v_accuracy > 1000) then
                raise exception using errcode = 'P0001', message = 'WALK_IN_LOCATION_IMPRECISE';
            end if;
            v_distance := 2 * 6371000 * asin(sqrt(
                power(sin(radians(v_lat - v_branch_lat) / 2), 2)
                + cos(radians(v_branch_lat)) * cos(radians(v_lat)) * power(sin(radians(v_lon - v_branch_lon) / 2), 2)));
            if v_distance - least(coalesce(v_accuracy, 0), 150) > v_biz.walk_in_join_radius_m then
                raise exception using errcode = 'P0001',
                    message = format('WALK_IN_TOO_FAR:%s:%s', (round(v_distance / 50) * 50)::integer, v_biz.walk_in_join_radius_m);
            end if;
        end if;
        v_reason := private.walk_in_client_refusal(v_biz_id, v_client, v_day);
        if v_reason is not null then
            raise exception using errcode = 'P0001', message = 'WALK_IN_' || upper(v_reason);
        end if;
    elsif (v_client is not null and exists (select 1 from public.walk_in_queue_entries e
                                              where e.biz_id = v_biz_id and e.client_id = v_client
                                                and e.status in ('waiting', 'called', 'serving')))
       or (v_phone_e164 is not null and exists (select 1 from public.walk_in_queue_entries e
                                                  where e.biz_id = v_biz_id and e.client_phone_e164 = v_phone_e164
                                                    and e.status in ('waiting', 'called', 'serving'))) then
        raise exception using errcode = 'P0001', message = 'WALK_IN_ALREADY_QUEUED';
    end if;

    -- The masters of this branch (home branch or working here today), locked in id order (the staff row is
    -- the lock of every booking command).
    select array_agg(st.id order by st.id) into v_candidates
      from public.staff st
     where st.biz_id = v_biz_id and st.is_active is true
       and (st.id = v_staff
            or (v_staff is null and (st.branch_id = v_branch or private.walk_in_staff_branch(st.id, v_day) = v_branch)));
    if v_candidates is null then
        raise exception using errcode = 'P0001', message = case when v_staff is null then 'WALK_IN_NO_STAFF_AVAILABLE' else 'WALK_IN_STAFF_UNAVAILABLE' end;
    end if;
    perform 1 from public.staff st where st.id = any(v_candidates) order by st.id for update;
    select coalesce(jsonb_agg(private.walk_in_evaluate(v_biz_id, v_branch, c, v_services, v_as, v_day) order by c), '[]'::jsonb)
      into v_options from unnest(v_candidates) c;
    if v_staff is not null then
        v_best := v_options->0;
    else
        select coalesce(jsonb_agg(o), '[]'::jsonb) into v_options
          from jsonb_array_elements(v_options) o where o->>'reason' is distinct from 'not_working_today' and o->>'reason' is distinct from 'staff_unavailable';
        v_best := private.walk_in_pick(v_biz_id, v_options);
    end if;
    if not (v_best->>'available')::boolean then
        raise exception using errcode = 'P0001', message = 'WALK_IN_' || upper(v_best->>'reason');
    end if;
    v_staff := (v_best->>'staff_id')::uuid;
    v_start := (v_best->>'eta_start')::timestamptz;
    select sum((s->>'duration_min')::integer) into v_minutes from jsonb_array_elements(v_services) s;

    insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source,
                                client_id, client_name, client_phone)
    values (v_biz_id, v_branch, (v_services->0->>'service_id')::uuid, v_staff, v_start, v_start + make_interval(mins => v_minutes),
            'confirmed', 'walk_in', v_client, case when v_client is null then v_name end, case when v_client is null then v_phone end)
    returning id into v_booking;
    if jsonb_array_length(v_services) > 1 then
        insert into public.booking_services(booking_id, service_id, duration_min, order_index)
            select v_booking, (s->>'service_id')::uuid, (s->>'duration_min')::integer, (s->>'order_index')::integer
              from jsonb_array_elements(v_services) s;
    end if;
    begin
        insert into public.walk_in_queue_entries(biz_id, branch_id, staff_id, booking_id, queue_day, client_id, client_phone_e164,
                                                 origin, created_by, request_id, request_hash)
        values (v_biz_id, v_branch, v_staff, v_booking, v_day, v_client, case when v_client is null then v_phone_e164 end,
                p_origin, p_actor, p_request_id, v_hash)
        returning id into v_entry;
    exception when unique_violation then
        raise exception using errcode = 'P0001', message = 'WALK_IN_ALREADY_QUEUED';
    end;
    -- 20261231290000: who joined or was added, by whom.
    perform private.booking_created_event(v_booking, p_actor, 'queue', v_as = 'client');
    if v_as = 'client' then
        perform private.walk_in_enqueue(v_booking, 'queue_joined');
    end if;
    return jsonb_build_object('entry', private.walk_in_entry_view(v_entry, v_as = 'client'), 'replayed', false);
end;
$$;

revoke all on function public.create_confirmed_booking(uuid, jsonb, text, uuid), public.create_internal_booking_request(uuid, jsonb, uuid),
    public.walk_in_join(uuid, jsonb, uuid, text) from public, anon, authenticated;
grant execute on function public.create_confirmed_booking(uuid, jsonb, text, uuid), public.create_internal_booking_request(uuid, jsonb, uuid),
    public.walk_in_join(uuid, jsonb, uuid, text) to service_role;

-- --------------------------------------------------------------- 3. the history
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
                       'after_move', private.booking_event_after_move(e.booking_id, e.kind, e.actor_role, e.notification_revision),
                       'old_start_at', e.old_start_at, 'new_start_at', e.new_start_at,
                       'old_staff_name', (select s.full_name from public.staff s where s.id = e.old_staff_id),
                       'new_staff_name', (select s.full_name from public.staff s where s.id = e.new_staff_id)) order by e.created_at, e.id)
              from (select * from public.booking_events x where x.booking_id = p_booking_id and x.kind <> 'created' order by x.created_at desc, x.id limit 100) e), '[]'::jsonb));
end;
$function$;

revoke all on function public.booking_history(uuid, uuid) from public, anon, authenticated;
grant execute on function public.booking_history(uuid, uuid) to service_role;

commit;

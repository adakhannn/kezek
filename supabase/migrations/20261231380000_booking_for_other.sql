-- Booking for someone else (docs/assistant/ASSISTANT.md, item 8): a grandson books his grandmother.
--
-- 1. public.bookings.for_other: the visitor is not the account that booked. The booking stays the booker's (client_id,
--    phone, messages, cancelling); client_name is the visitor, so every team screen names the person who comes. No new
--    personal data column: the account deletion and the retention job already clear client_name.
-- 2. public.create_confirmed_booking (body of 20261231290000): an optional visitor_name of a signed-in client.
-- 3. The visitor's name leaves a chat draft as soon as the draft is settled (site, app and messengers).
--
-- Rollback: re-run create_confirmed_booking of 20261231290000 (with its revoke and grant);
--   drop trigger assistant_booking_drafts_forget_visitor on public.assistant_booking_drafts;
--   drop trigger whatsapp_assistant_drafts_forget_visitor on public.whatsapp_assistant_drafts;
--   drop function private.assistant_draft_forget_visitor();
--   alter table public.bookings drop column for_other;

begin;

set local lock_timeout = '5s';

alter table public.bookings add column for_other boolean not null default false;
comment on column public.bookings.for_other is
    'The client booked for someone else: client_name is the visitor, client_id and client_phone are the booker''s.';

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
  v_visitor text;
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
    'staff_id', v_staff_id, 'start_at', extract(epoch from v_start), 'services', v_services,
    'client_name', case when v_guest then trim(p_payload->>'client_name') end,
    'client_phone', case when v_guest then trim(p_payload->>'client_phone') end,
    'client_email', case when v_guest then trim(p_payload->>'client_email') end
  );
  -- Only when given: the hash of every other command stays as it was, so a replay across this migration still matches.
  if v_visitor is not null then v_payload := v_payload || jsonb_build_object('visitor_name', v_visitor); end if;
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
  if v_visitor is not null then
    update public.bookings set client_name = v_visitor, for_other = true where id = v_booking_id;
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

revoke all on function public.create_confirmed_booking(uuid, jsonb, text, uuid) from public, anon, authenticated;
grant execute on function public.create_confirmed_booking(uuid, jsonb, text, uuid) to service_role;

create function private.assistant_draft_forget_visitor()
returns trigger
language plpgsql
set search_path to 'pg_catalog'
as $$
begin
    new.payload := new.payload - 'visitor_name';
    new.summary := new.summary - 'visitor_name';
    return new;
end;
$$;
comment on function private.assistant_draft_forget_visitor() is
    'A settled chat draft keeps no name of the person it was for.';
revoke all on function private.assistant_draft_forget_visitor() from public, anon, authenticated;

create trigger assistant_booking_drafts_forget_visitor
    before update of status on public.assistant_booking_drafts
    for each row when (new.status in ('confirmed', 'cancelled', 'expired') and new.payload ? 'visitor_name')
    execute function private.assistant_draft_forget_visitor();
create trigger whatsapp_assistant_drafts_forget_visitor
    before update of status on public.whatsapp_assistant_drafts
    for each row when (new.status in ('confirmed', 'cancelled', 'expired') and new.payload ? 'visitor_name')
    execute function private.assistant_draft_forget_visitor();

commit;

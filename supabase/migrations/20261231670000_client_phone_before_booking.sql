-- A client's booking always has a phone (owner's decision of 23 December 2026, docs/OUTSIDE_REVIEW_2026-12-23.md): an account
-- without a number could book, and the business had nobody to call. A guest gave a number already.
--
-- 1. private.client_contact_phone(user): the number of an account, normalised: the profile's, else the one it signs in with,
--    else the confirmed WhatsApp. The website and the app ask before the booking (clientContactPhone in
--    packages/shared-client/src/phoneInput.ts), with the confirmed WhatsApp filled in.
-- 2. public.create_confirmed_booking (body of 20261231380000): a signed-in client may send client_phone. The booking gets it, and
--    so does a profile without a working number. No number at all: CLIENT_PHONE_REQUIRED, after the answer to a repeated
--    request. A typed text that is not a number: INVALID_CLIENT_PHONE. client_phone of the booking is now always normalised;
--    before, a booking of several services missed the number an account signs in with.
-- 3. The Telegram chat asks an account without a number for it with the same button as a guest: whatsapp_assistant_claim_draft
--    and telegram_assistant_share_contact (bodies of 20261231150000).
--
-- Bookings made by the business, at the desk and in the live queue do not change.
--
-- ORDER: the site first, then this file. The old function does not read client_phone, so the new site books on the old database
-- as before; the old site answers the new refusal with a general «the parameters are no longer valid».
--
-- Rollback: run the previous bodies of public.create_confirmed_booking (20261231380000), public.whatsapp_assistant_claim_draft and
--   public.telegram_assistant_share_contact (20261231150000), then drop function private.client_contact_phone(uuid).
--   Rolling back the site means this rollback too: an older site cannot ask for the number, so an account without one could not book.

begin;

set local lock_timeout = '5s';

create or replace function private.client_contact_phone(p_user uuid)
returns text
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select coalesce(public.normalize_booking_phone(p.phone), public.normalize_booking_phone(u.phone),
                    case when p.whatsapp_verified then public.normalize_booking_phone(p.whatsapp_phone) end)
      from auth.users u left join public.profiles p on p.id = u.id
     where u.id = p_user;
$$;

comment on function private.client_contact_phone(uuid) is
    'The number a business calls about a booking of this account, +996555123456, or null: the profile, the sign-in, the confirmed WhatsApp.';
revoke all on function private.client_contact_phone(uuid) from public, anon, authenticated;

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
    -- The profile keeps the number typed here unless it has one that works; a new account gets its profile row now (a
    -- booking of several services needs it).
    if v_own_phone is not null or not exists (select 1 from public.profiles where id = v_user_id) then
      insert into public.profiles as p (id, full_name, phone)
        select u.id, coalesce(u.raw_user_meta_data->>'full_name', u.email, 'Пользователь'), v_phone
          from auth.users u where u.id = v_user_id
        on conflict (id) do update set phone = excluded.phone where public.normalize_booking_phone(p.phone) is null;
    end if;
    if coalesce(jsonb_array_length(v_services), 0) > 0 then
      v_booking_id := public._hold_complex_slot_for_actor(v_biz_id, v_branch_id, v_staff_id, v_start, v_services, v_user_id);
    else
      v_booking_id := public._hold_slot_for_actor(v_biz_id, v_branch_id, v_service_id, v_staff_id, v_start, v_user_id);
    end if;
    update public.bookings
       set client_phone = v_phone, client_name = coalesce(v_visitor, client_name), for_other = v_visitor is not null
     where id = v_booking_id;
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
$function$;

revoke all on function public.create_confirmed_booking(uuid, jsonb, text, uuid) from public, anon, authenticated;
grant execute on function public.create_confirmed_booking(uuid, jsonb, text, uuid) to service_role;

CREATE OR REPLACE FUNCTION public.whatsapp_assistant_claim_draft(p_id uuid, p_phone_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_row public.whatsapp_assistant_drafts;
    v_settled jsonb;
begin
    perform private.whatsapp_assistant_service_guard();
    if p_id is null or p_phone_hash is null or p_phone_hash !~ '^[0-9a-f]{64}$' then
        raise exception using errcode = '22023', message = 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID';
    end if;
    select * into v_row from public.whatsapp_assistant_drafts where id = p_id and phone_hash = p_phone_hash for update;
    if not found then
        return jsonb_build_object('outcome', 'not_found');
    end if;
    if v_row.status = 'confirmed' then
        return jsonb_build_object('outcome', 'confirmed', 'booking_id', v_row.booking_id, 'biz_id', v_row.biz_id,
                                  'client_id', v_row.client_id, 'summary', v_row.summary);
    end if;
    if v_row.status = 'cancelled' then
        return jsonb_build_object('outcome', 'cancelled');
    end if;
    if not private.booking_chat_global(v_row.channel) then
        return jsonb_build_object('outcome', 'disabled');
    end if;
    if v_row.status = 'confirming' then
        if v_row.claimed_at > now() - interval '60 seconds' then
            return jsonb_build_object('outcome', 'busy');
        end if;
        if now() > v_row.expires_at + interval '10 minutes' then
            v_settled := private.whatsapp_assistant_draft_settle_stale(v_row.id);
            if v_settled ->> 'outcome' = 'confirmed' then
                return v_settled || jsonb_build_object('client_id', v_row.client_id, 'summary', v_row.summary);
            end if;
            return v_settled;
        end if;
        update public.whatsapp_assistant_drafts set claimed_at = now() where id = v_row.id;
        return jsonb_build_object('outcome', 'claimed', 'retry', true, 'biz_id', v_row.biz_id, 'client_id', v_row.client_id,
                                  'payload', v_row.payload, 'summary', v_row.summary, 'contact', v_row.contact);
    end if;
    if v_row.status = 'expired' or v_row.expires_at <= now() then
        update public.whatsapp_assistant_drafts
           set status = 'expired', finished_at = coalesce(finished_at, now()), contact = null, summary = summary - 'client'
         where id = v_row.id;
        return jsonb_build_object('outcome', 'expired');
    end if;
    -- A Telegram person without a number: the press asks for it, the draft stays proposed. A guest always; since
    -- 20261231670000 an account too, when it has no number for the business to call.
    if v_row.channel = 'telegram' and v_row.contact is null
       and (v_row.client_id is null or private.client_contact_phone(v_row.client_id) is null) then
        update public.whatsapp_assistant_drafts set contact_requested_at = now() where id = v_row.id;
        return jsonb_build_object('outcome', 'contact_required', 'biz_id', v_row.biz_id, 'client_id', v_row.client_id);
    end if;
    update public.whatsapp_assistant_drafts set status = 'confirming', claimed_at = now() where id = v_row.id;
    return jsonb_build_object('outcome', 'claimed', 'retry', false, 'biz_id', v_row.biz_id, 'client_id', v_row.client_id,
                              'payload', v_row.payload, 'summary', v_row.summary, 'contact', v_row.contact);
end;
$function$;

revoke all on function public.whatsapp_assistant_claim_draft(uuid, text) from public, anon, authenticated;
grant execute on function public.whatsapp_assistant_claim_draft(uuid, text) to service_role;

CREATE OR REPLACE FUNCTION public.telegram_assistant_share_contact(p_phone_hash text, p_contact jsonb, p_message uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_id uuid;
    v_open boolean;
begin
    perform private.whatsapp_assistant_service_guard();
    if p_phone_hash is null or p_phone_hash !~ '^[0-9a-f]{64}$' or p_message is null
       or p_contact is null or jsonb_typeof(p_contact) <> 'object' or octet_length(p_contact::text) > 512
       or coalesce(p_contact ->> 'phone', '') !~ '^\+[0-9]{7,15}$'
       or coalesce(p_contact ->> 'secret', '') !~ '^[0-9a-f]{64}$'
       or char_length(coalesce(p_contact ->> 'name', '')) not between 1 and 60 then
        raise exception using errcode = '22023', message = 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID';
    end if;
    select d.id into v_id from public.whatsapp_assistant_drafts d
     where d.phone_hash = p_phone_hash and d.channel = 'telegram' and d.contact_message_id = p_message;
    if found then
        return jsonb_build_object('outcome', 'attached', 'id', v_id);
    end if;
    select d.id, d.status = 'proposed' and d.expires_at > now() into v_id, v_open from public.whatsapp_assistant_drafts d
     where d.phone_hash = p_phone_hash and d.channel = 'telegram' and d.contact is null
       and d.contact_message_id is null and d.contact_requested_at > now() - interval '24 hours' and d.status in ('proposed', 'expired')
     order by d.contact_requested_at desc limit 1
     for update;
    if not found then
        return jsonb_build_object('outcome', 'none');
    end if;
    if not v_open then
        return jsonb_build_object('outcome', 'expired');
    end if;
    update public.whatsapp_assistant_drafts set contact = p_contact, contact_message_id = p_message where id = v_id;
    return jsonb_build_object('outcome', 'attached', 'id', v_id);
end;
$function$;

revoke all on function public.telegram_assistant_share_contact(text, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.telegram_assistant_share_contact(text, jsonb, uuid) to service_role;

commit;

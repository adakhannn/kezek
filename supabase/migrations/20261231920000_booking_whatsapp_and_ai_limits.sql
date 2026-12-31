-- Three limits with a reason each (the owner, 31 December 2026): how many visits one person books, how many WhatsApp messages a place sends while
-- Kelchi is free, and a word to the administrator when the AI costs more than expected.
--
-- 1. VISITS OF ONE PERSON (docs/BUGS.md B-120). A guest has had limits since 20261201090000, an account had none: one person could take every free
--    hour of a master for 60 days ahead, and each visit writes to the master, the owner and the person. Of what a person books online:
--      CLIENT_BUSINESS_LIMIT  at most 5 future visits in one business (confirmed, paid or a live hold);
--      CLIENT_DAILY_LIMIT     at most 10 visits made in a calendar day in all businesses together. The cancelled ones count, so booking and
--                             cancelling without end is one of the ten too.
--    The place itself books without a limit: what its cabinet writes down has created_via = 'staff' and is not counted, and its own people are let
--    through on the client's page as well. A place in the live queue has limits of its own (20261213090000) and is not counted. A visit is moved
--    without a limit: it takes no second time, and the money of its messages is limited below. A course of ten visits is written down by the
--    place, or the client books the next one after each visit.
--    The calendar day is the one of the business, as for guests. The two counts read bookings_biz_client_start_idx and
--    bookings_client_created_at_idx.
--    Concurrency: the counts are read under a lock on the account, taken after the receipt (a repeated request answers before any limit) and before
--    the row of the master, so parallel requests of one account cannot both pass.
--
-- 2. WHATSAPP BEFORE THE PAID TARIFFS. Meta takes about 0.75 som for a message and Kelchi pays it. A busy salon sends up to 1 300 som a month while
--    it pays nothing, and we have found no limit on Meta's side. Before the launch business_effective_plan said "no limit"; now it says
--    billing_settings.whatsapp_prelaunch_quota, 50 a month for each business (the administrator changes it in the panel). Everything that asks the
--    plan follows: the planner of messages, review requests and return reminders, the tariff page. The other channels stay without a limit.
--
-- 3. WHAT THE AI COSTS. The limits of the assistants stay as they are; nothing here switches them off. ai_spending() adds up what the month has cost
--    Kelchi; the daily health check writes to the administrators when it grows by billing_settings.ai_alert_micro_usd ($10), once for each such
--    step (ai_spending_told). The chat of the home page belongs to no business and had no row anywhere, so its cost gets one a day
--    (home_assistant_usage): numbers only, no text and no person.
--
-- 4. WHOM THE MESSENGERS REACH. Since the second limit WhatsApp goes only to a person whom Telegram does not reach, so the switch of Telegram in the
--    profile has to be true.
--      B-125  A person may block the bot, or connect Telegram and never open the bot. The site then switches Telegram off, and
--             profiles.telegram_closed_at says since when: a message to the bot, or Telegram connected anew, switches it on again. A switch the
--             person turned off has no date and stays off, and every turn of the switch takes the date away (profiles_telegram_closed_mark).
--      B-126  Saving the profile wrote "off" for a messenger that was not connected, so one connected later stayed silent and nobody said why. The
--             site no longer writes it; the rows already written get their default back here. The choice of a person who has the messenger
--             connected stays.
--
-- ORDER: right after the site that came with it. Without this file that site makes visits as before, finds no closed chats and no sums of the AI, and says
-- so in its log. The other way round the former site would refuse the sixth visit without the reason, and would write "off" again after the correction.
-- Rollback: create or replace the three functions with their bodies from supabase/generated/function-definitions.sql of the commit before this file;
-- the columns, the tables, the trigger and the new functions may stay. After a rollback of the site and a new release repeat the two updates at the end.
begin;
set local lock_timeout = '3s';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Visits of one person
-- ---------------------------------------------------------------------------------------------------------------

create function public.assert_client_booking_limits(p_biz_id uuid, p_client_id uuid) returns void
    language plpgsql security definer
    set search_path to 'public', 'pg_temp'
as $function$
declare
  v_tz text;
  v_refused text;
begin
  perform pg_advisory_xact_lock(hashtextextended('kezek:client-booking:' || p_client_id::text, 0));

  select coalesce(nullif(tz, ''), 'Asia/Bishkek') into v_tz from public.businesses where id = p_biz_id;
  v_tz := coalesce(v_tz, 'Asia/Bishkek');

  if (select count(*) from public.bookings b
      where b.biz_id = p_biz_id and b.client_id = p_client_id
        and b.created_via = 'online' and b.source is distinct from 'walk_in'
        and b.start_at > now()
        and (b.status in ('confirmed', 'paid') or (b.status = 'hold' and b.expires_at > now()))) >= 5 then
    v_refused := 'CLIENT_BUSINESS_LIMIT';
  elsif (select count(*) from public.bookings b
      where b.client_id = p_client_id
        and b.created_via = 'online' and b.source is distinct from 'walk_in'
        and b.created_at >= date_trunc('day', now() at time zone v_tz) at time zone v_tz) >= 10 then
    v_refused := 'CLIENT_DAILY_LIMIT';
  end if;
  if v_refused is null then return; end if;

  -- The owner, the masters and the administrators of the place book as many visits as it needs.
  if private.books_for_every_master(p_biz_id, p_client_id) then return; end if;
  raise exception using errcode = 'P0001', message = v_refused;
end;
$function$;
revoke all on function public.assert_client_booking_limits(uuid, uuid) from public, anon, authenticated, service_role;
comment on function public.assert_client_booking_limits(uuid, uuid) is
    'Refuses an online booking of an account over 5 future visits in the business or 10 made today. Called by create_confirmed_booking only. 20261231920000.';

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
    -- 20261231920000: one account cannot take every free hour of a master.
    perform public.assert_client_booking_limits(v_biz_id, v_user_id);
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

-- ---------------------------------------------------------------------------------------------------------------
-- 2. WhatsApp before the paid tariffs
-- ---------------------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.business_effective_plan(p_biz uuid)
 RETURNS TABLE(launched boolean, plan_code text, status text, max_active_staff integer, max_branches integer, whatsapp_monthly_quota integer, features text[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_grace integer;
    v_sub public.business_subscriptions%rowtype;
    v_code text;
    v_status text;
    v_plan public.billing_plans%rowtype;
begin
    if not private.billing_launched() then
        -- 20261231920000: free for the business, not for Kelchi, who pays Meta for every WhatsApp message.
        return query select false, null::text, null::text, null::integer, null::integer,
            (select s.whatsapp_prelaunch_quota from public.billing_settings s where s.id),
            array['finance', 'promotions', 'analytics_full', 'visit_packages', 'branch_analytics', 'priority_support']::text[];
        return;
    end if;
    select s.grace_days into v_grace from public.billing_settings s where s.id;
    select * into v_sub from public.business_subscriptions s where s.biz_id = p_biz;
    if not found then
        v_code := 'start';
        v_status := 'free';
    elsif v_sub.status = 'trialing' and v_sub.trial_ends_at > now() then
        v_code := v_sub.plan_code;
        v_status := 'trialing';
    elsif v_sub.status = 'active' and v_sub.current_period_end > now() then
        v_code := v_sub.plan_code;
        v_status := 'active';
    elsif v_sub.status = 'active' and not v_sub.cancel_at_period_end
        and v_sub.current_period_end + make_interval(days => coalesce(v_grace, 0)) > now() then
        -- the tick has not run yet: the grace period applies with the plan that follows (pending downgrade)
        v_code := coalesce(v_sub.pending_plan_code, v_sub.plan_code);
        v_status := 'past_due';
    elsif v_sub.status = 'past_due' and v_sub.grace_ends_at > now() then
        v_code := v_sub.plan_code;
        v_status := 'past_due';
    else
        v_code := 'start';
        v_status := 'free';
    end if;
    select * into v_plan from public.billing_plans p where p.code = v_code;
    return query select true, v_plan.code, v_status, v_plan.max_active_staff, v_plan.max_branches,
        v_plan.whatsapp_monthly_quota, v_plan.features;
end;
$function$;

CREATE OR REPLACE FUNCTION public.update_billing_settings(p_patch jsonb, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_before public.billing_settings%rowtype;
    v_after public.billing_settings%rowtype;
    v_tax jsonb;
    v_key text;
begin
    if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
        raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:patch';
    end if;
    for v_key in select jsonb_object_keys(p_patch) loop
        if v_key not in ('seller', 'tax_profile', 'offer_version', 'offer_url', 'tariff_rules_url', 'grace_days',
            'trial_days', 'launch_trial_days', 'renewal_notice_days',
            'assistant_prelaunch_quota', 'assistant_trial_quota',
            'assistant_prelaunch_cost_cap_micro_usd', 'assistant_trial_cost_cap_micro_usd',
            'client_assistant_prelaunch_quota', 'client_assistant_trial_quota',
            'client_assistant_prelaunch_cost_cap_micro_usd', 'client_assistant_trial_cost_cap_micro_usd',
            'weekly_digest_monthly_cost_cap_micro_usd', 'whatsapp_assistant_enabled', 'telegram_assistant_enabled',
            'whatsapp_prelaunch_quota', 'ai_alert_micro_usd') then
            raise exception using errcode = 'P0001', message = format('BILLING_INVALID_INPUT:%s', v_key);
        end if;
    end loop;
    if p_patch ? 'whatsapp_assistant_enabled' and jsonb_typeof(p_patch -> 'whatsapp_assistant_enabled') <> 'boolean' then
        raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:whatsapp_assistant_enabled';
    end if;
    if p_patch ? 'telegram_assistant_enabled' and jsonb_typeof(p_patch -> 'telegram_assistant_enabled') <> 'boolean' then
        raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:telegram_assistant_enabled';
    end if;
    select * into v_before from public.billing_settings s where s.id for update;
    if p_patch ? 'seller' and jsonb_typeof(p_patch -> 'seller') <> 'object' then
        raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:seller';
    end if;
    if p_patch ? 'tax_profile' then
        v_tax := p_patch -> 'tax_profile';
        if jsonb_typeof(v_tax) <> 'object' or coalesce(v_tax ->> 'mode', '') not in ('none', 'vat_included')
            or coalesce(v_tax ->> 'effective_from', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
            or (v_tax ->> 'mode' = 'vat_included' and (
                coalesce(v_tax ->> 'vat_percent', '') !~ '^[0-9]{1,2}(\.[0-9]{1,2})?$'
                or coalesce(v_tax ->> 'sales_tax_percent', '0') !~ '^[0-9]{1,2}(\.[0-9]{1,2})?$')) then
            raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:tax_profile';
        end if;
    end if;
    if p_patch ? 'offer_version' and (p_patch ->> 'offer_version') is distinct from v_before.offer_version
        and exists (select 1 from public.billing_offer_acceptances a where a.offer_version = p_patch ->> 'offer_version') then
        raise exception using errcode = 'P0001', message = 'BILLING_OFFER_VERSION_USED';
    end if;
    update public.billing_settings s set
        seller = case when p_patch ? 'seller' then p_patch -> 'seller' else s.seller end,
        tax_profile = case when p_patch ? 'tax_profile' then p_patch -> 'tax_profile' else s.tax_profile end,
        offer_version = case when p_patch ? 'offer_version' then p_patch ->> 'offer_version' else s.offer_version end,
        offer_url = case when p_patch ? 'offer_url' then p_patch ->> 'offer_url' else s.offer_url end,
        tariff_rules_url = case when p_patch ? 'tariff_rules_url' then p_patch ->> 'tariff_rules_url' else s.tariff_rules_url end,
        grace_days = case when p_patch ? 'grace_days' then (p_patch ->> 'grace_days')::integer else s.grace_days end,
        trial_days = case when p_patch ? 'trial_days' then (p_patch ->> 'trial_days')::integer else s.trial_days end,
        launch_trial_days = case when p_patch ? 'launch_trial_days' then (p_patch ->> 'launch_trial_days')::integer else s.launch_trial_days end,
        renewal_notice_days = case when p_patch ? 'renewal_notice_days' then (p_patch ->> 'renewal_notice_days')::integer else s.renewal_notice_days end,
        assistant_prelaunch_quota = coalesce((p_patch ->> 'assistant_prelaunch_quota')::integer, s.assistant_prelaunch_quota),
        assistant_trial_quota = coalesce((p_patch ->> 'assistant_trial_quota')::integer, s.assistant_trial_quota),
        assistant_prelaunch_cost_cap_micro_usd = coalesce((p_patch ->> 'assistant_prelaunch_cost_cap_micro_usd')::bigint,
            s.assistant_prelaunch_cost_cap_micro_usd),
        assistant_trial_cost_cap_micro_usd = coalesce((p_patch ->> 'assistant_trial_cost_cap_micro_usd')::bigint,
            s.assistant_trial_cost_cap_micro_usd),
        client_assistant_prelaunch_quota = coalesce((p_patch ->> 'client_assistant_prelaunch_quota')::integer,
            s.client_assistant_prelaunch_quota),
        client_assistant_trial_quota = coalesce((p_patch ->> 'client_assistant_trial_quota')::integer, s.client_assistant_trial_quota),
        client_assistant_prelaunch_cost_cap_micro_usd = coalesce((p_patch ->> 'client_assistant_prelaunch_cost_cap_micro_usd')::bigint,
            s.client_assistant_prelaunch_cost_cap_micro_usd),
        client_assistant_trial_cost_cap_micro_usd = coalesce((p_patch ->> 'client_assistant_trial_cost_cap_micro_usd')::bigint,
            s.client_assistant_trial_cost_cap_micro_usd),
        weekly_digest_monthly_cost_cap_micro_usd = coalesce((p_patch ->> 'weekly_digest_monthly_cost_cap_micro_usd')::bigint,
            s.weekly_digest_monthly_cost_cap_micro_usd),
        whatsapp_assistant_enabled = coalesce((p_patch ->> 'whatsapp_assistant_enabled')::boolean, s.whatsapp_assistant_enabled),
        telegram_assistant_enabled = coalesce((p_patch ->> 'telegram_assistant_enabled')::boolean, s.telegram_assistant_enabled),
        whatsapp_prelaunch_quota = coalesce((p_patch ->> 'whatsapp_prelaunch_quota')::integer, s.whatsapp_prelaunch_quota),
        ai_alert_micro_usd = coalesce((p_patch ->> 'ai_alert_micro_usd')::bigint, s.ai_alert_micro_usd),
        updated_at = now(),
        updated_by = p_actor
     where s.id
    returning * into v_after;
    perform private.billing_event(null, p_actor, 'settings.updated', jsonb_build_object(
        'before', to_jsonb(v_before), 'after', to_jsonb(v_after)));
    return to_jsonb(v_after);
end;
$function$;

-- ---------------------------------------------------------------------------------------------------------------
-- 3. What the AI costs
-- ---------------------------------------------------------------------------------------------------------------

create table public.home_assistant_usage (
    day date primary key,
    messages integer not null default 0 check (messages >= 0),
    cost_micro_usd bigint not null default 0 check (cost_micro_usd >= 0)
);
comment on table public.home_assistant_usage is
    'The chat of the home page, a row a day (Asia/Bishkek): messages answered and what the model cost, in micro-USD. No text, no person. Service role only. 20261231920000.';
alter table public.home_assistant_usage enable row level security;
revoke all on table public.home_assistant_usage from public, anon, authenticated, service_role;
grant select on table public.home_assistant_usage to service_role;

create table public.ai_spending_alerts (
    month date primary key check (extract(day from month) = 1),
    told_micro_usd bigint not null check (told_micro_usd > 0),
    told_at timestamptz not null default now()
);
comment on table public.ai_spending_alerts is
    'How much the AI had cost in the month when the administrators were last told about it. Service role only. 20261231920000.';
alter table public.ai_spending_alerts enable row level security;
revoke all on table public.ai_spending_alerts from public, anon, authenticated, service_role;
grant select on table public.ai_spending_alerts to service_role;

-- One message of the home page's chat: called after the answer has gone out.
create function public.home_assistant_record_usage(p_cost_micro_usd bigint) returns void
    language sql security definer
    set search_path to 'pg_catalog', 'public'
as $function$
    insert into public.home_assistant_usage as u (day, messages, cost_micro_usd)
    values ((now() at time zone 'Asia/Bishkek')::date, 1, greatest(coalesce(p_cost_micro_usd, 0), 0))
    on conflict (day) do update set messages = u.messages + 1, cost_micro_usd = u.cost_micro_usd + excluded.cost_micro_usd;
$function$;
revoke all on function public.home_assistant_record_usage(bigint) from public, anon, authenticated;
grant execute on function public.home_assistant_record_usage(bigint) to service_role;
comment on function public.home_assistant_record_usage(bigint) is
    'Adds one answered message of the home page''s chat and its cost to today''s row. Service role. 20261231920000.';

-- The calendar month of p_now in Asia/Bishkek, from its first day to its last: the month before is asked for too, in the first days of the next one. The
-- rows of a month are few (each business has a limit of messages), so no index of its own.
create function public.ai_spending(p_now timestamptz default now()) returns jsonb
    language plpgsql stable security definer
    set search_path to 'pg_catalog', 'public'
as $function$
declare
    v_month constant date := date_trunc('month', p_now at time zone 'Asia/Bishkek')::date;
    v_next constant date := (v_month + interval '1 month')::date;
    v_from constant timestamptz := v_month::timestamp at time zone 'Asia/Bishkek';
    v_to constant timestamptz := v_next::timestamp at time zone 'Asia/Bishkek';
    v_clients bigint;
    v_home bigint;
    v_cabinet bigint;
    v_tips bigint;
begin
    select coalesce(sum(u.cost_micro_usd), 0) into v_clients from public.client_assistant_usage u where u.created_at >= v_from and u.created_at < v_to;
    select coalesce(sum(u.cost_micro_usd), 0) into v_home from public.home_assistant_usage u where u.day >= v_month and u.day < v_next;
    select coalesce(sum(u.cost_micro_usd), 0) into v_cabinet from public.assistant_usage u where u.created_at >= v_from and u.created_at < v_to;
    select coalesce(sum(d.cost_micro_usd), 0) into v_tips from public.weekly_digests d
     where d.advice_settled_at >= v_from and d.advice_settled_at < v_to;
    return jsonb_build_object(
        'month', v_month,
        'client_chat', v_clients,
        'home_chat', v_home,
        'cabinet', v_cabinet,
        'weekly_tips', v_tips,
        'total', v_clients + v_home + v_cabinet + v_tips,
        'alert_from', (select s.ai_alert_micro_usd from public.billing_settings s where s.id),
        'told', coalesce((select a.told_micro_usd from public.ai_spending_alerts a where a.month = v_month), 0));
end;
$function$;
revoke all on function public.ai_spending(timestamptz) from public, anon, authenticated;
grant execute on function public.ai_spending(timestamptz) to service_role;
comment on function public.ai_spending(timestamptz) is
    'What the AI has cost Kelchi in the month of p_now, in micro-USD, by where it works, with the threshold of the alarm and the sum it last told about. Service role. 20261231920000.';

create function public.ai_spending_told(p_month date, p_micro_usd bigint) returns void
    language sql security definer
    set search_path to 'pg_catalog', 'public'
as $function$
    insert into public.ai_spending_alerts as a (month, told_micro_usd) values (p_month, p_micro_usd)
    on conflict (month) do update set told_micro_usd = greatest(a.told_micro_usd, excluded.told_micro_usd), told_at = now();
$function$;
revoke all on function public.ai_spending_told(date, bigint) from public, anon, authenticated;
grant execute on function public.ai_spending_told(date, bigint) to service_role;
comment on function public.ai_spending_told(date, bigint) is
    'The administrators know about this sum of the month: the next message comes after another step of the threshold. Service role. 20261231920000.';

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Whom the messengers reach, and the columns of both tables. At the end: "alter table" keeps its table to itself until the commit, and every page
--    reads these two.
-- ---------------------------------------------------------------------------------------------------------------

create function private.profiles_telegram_closed_mark() returns trigger
    language plpgsql
    set search_path to 'pg_catalog'
as $function$
begin
    -- The site writes the switch and the date together. A switch that is turned without the date is somebody's choice, and a choice has no date; and
    -- nobody but the site writes the date.
    if new.notify_telegram is distinct from old.notify_telegram
       and (new.telegram_closed_at is not distinct from old.telegram_closed_at or current_user in ('anon', 'authenticated')) then
        new.telegram_closed_at := null;
    elsif current_user in ('anon', 'authenticated') then
        new.telegram_closed_at := old.telegram_closed_at;
    end if;
    return new;
end;
$function$;
revoke all on function private.profiles_telegram_closed_mark() from public, anon, authenticated;

alter table public.profiles add column telegram_closed_at timestamptz;
comment on column public.profiles.telegram_closed_at is
    'Since when the bot cannot write to this person: Telegram refused, and the site switched notify_telegram off. A message to the bot switches it on again. Null when the switch is the person''s own choice. 20261231920000.';
create trigger profiles_telegram_closed_mark before update of notify_telegram, telegram_closed_at on public.profiles
    for each row execute function private.profiles_telegram_closed_mark();

update public.profiles set notify_telegram = true
 where notify_telegram is false and (telegram_id is null or telegram_verified is not true);
update public.profiles set notify_whatsapp = true
 where notify_whatsapp is false and (whatsapp_phone is null or whatsapp_verified is not true);

alter table public.billing_settings
    add column whatsapp_prelaunch_quota integer not null default 50 check (whatsapp_prelaunch_quota between 0 and 1000000),
    add column ai_alert_micro_usd bigint not null default 10000000 check (ai_alert_micro_usd between 0 and 100000000000);
comment on column public.billing_settings.whatsapp_prelaunch_quota is
    'WhatsApp messages a month for each business before the tariffs are launched: Kelchi pays Meta for them. 20261231920000.';
comment on column public.billing_settings.ai_alert_micro_usd is
    'The administrators get a message each time the AI of the calendar month has cost this much more, in micro-USD; 0 = never. 20261231920000.';

commit;

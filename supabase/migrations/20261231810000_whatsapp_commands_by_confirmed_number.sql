-- The answers to WhatsApp commands («напомни», «подтвердить 1», «отмена 1») know a person by a confirmed number only.
--
-- public.process_whatsapp_inbox took the account whose profiles.phone equals the sender. That column is what somebody typed in the profile, nobody
-- checked it: whoever holds a number that another person typed by mistake, or that used to be theirs, was shown their bookings and could cancel them. And
-- the one who linked WhatsApp with a code, and gets our messages there, was told «записей не найдено» when the profile had another phone or none.
--
-- Now the account is the one that has confirmed the number, the same two sources as everywhere else (lib/whatsAppIdentityOwnershipService.ts, API-03):
-- profiles.whatsapp_phone with whatsapp_verified, or auth.users.phone with phone_confirmed_at. A booking made without an account belongs to its number, also
-- when the number has an account: WhatsApp has signed who writes. Nothing else in the body changes (it is the one of 20261231430000).
--
-- ORDER: after 20261231800000; independent of the site and the app.
-- Rollback: the body of 20261231430000.
-- Checked by scripts/test-whatsapp-inbox-isolated.cjs and scripts/booking-events-checks.sql.

CREATE OR REPLACE FUNCTION public.process_whatsapp_inbox(p_id uuid, p_token uuid, p_receiver text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET statement_timeout TO '4s'
 SET lock_timeout TO '3s'
AS $function$
declare
  item public.whatsapp_inbox; profile_id uuid; profile_count integer; booking_ids uuid[];
  target public.bookings; target_staff uuid; booking_id uuid; booking_count integer; reply text; list_text text; outcome text; locale text;
begin
  item:=public._locked_whatsapp_inbox(p_id,p_token);
  if item.receiver is distinct from p_receiver then raise exception 'INBOX_INVALID_INPUT'; end if;
  if item.reply_payload is not null then return jsonb_build_object('outcome',item.command_receipt->>'outcome','payload',item.reply_payload); end if;
  if exists(select 1 from public.whatsapp_messages where whatsapp_message_id=item.message_id) then raise exception 'INBOX_LEGACY_OUTCOME_UNKNOWN'; end if;
  if item.provider_timestamp<clock_timestamp()-interval '24 hours' then raise exception 'INBOX_MESSAGE_EXPIRED'; end if;
  -- WhatsApp has signed the number. Its account is the one that has confirmed it: linked to WhatsApp with a code, or the phone of the sign-in.
  -- profiles.phone is only what somebody typed. Two accounts that confirmed one number cannot select an identity.
  perform 1 from public.profiles p where p.whatsapp_phone=item.sender and p.whatsapp_verified is true for share;
  select count(*), (array_agg(o.id))[1] into profile_count,profile_id from (
    select p.id from public.profiles p where p.whatsapp_phone=item.sender and p.whatsapp_verified is true
    union
    select u.id from auth.users u where u.phone in (substr(item.sender,2),item.sender) and u.phone_confirmed_at is not null and u.deleted_at is null
  ) o;
  -- The language of the person's account, else of their latest booking, else Russian.
  if profile_count=1 then
    select to_jsonb(p)->>'preferred_locale' into locale from public.profiles p where p.id=profile_id;
  end if;
  if locale is null and profile_count<=1 then
    select to_jsonb(b)->>'client_locale' into locale from public.bookings b
      where (b.client_id=profile_id or (b.client_id is null and b.client_phone=item.sender))
        and to_jsonb(b)->>'client_locale' is not null
      order by b.created_at desc limit 1;
  end if;
  if locale is null or locale not in ('ru','ky','en') then locale:='ru'; end if;
  if profile_count>1 then
    outcome:='identity_ambiguous'; reply:=private.whatsapp_inbox_text(locale,'identity_ambiguous');
  elsif item.command='media' then
    outcome:='media_ack'; reply:=private.whatsapp_inbox_text(locale,'media_ack');
  elsif item.command='help' then
    outcome:='help'; reply:=private.whatsapp_inbox_text(locale,'help');
  else
    -- The bookings of that account, and those made without an account with this very number.
    select array_agg(b.id order by b.start_at,b.id) into booking_ids from (
      select b.id,b.start_at from public.bookings b
      where (b.client_id=profile_id or (b.client_id is null and b.client_phone=item.sender))
        and b.status::text in ('hold','confirmed','paid') and b.start_at>=clock_timestamp()
      order by b.start_at,b.id limit 10
    ) b;
    booking_count:=coalesce(array_length(booking_ids,1),0);
    select string_agg(format('%s. %s (%s) — %s; %s; %s; %s',
      array_position(booking_ids,b.id),to_char(b.start_at at time zone coalesce(to_jsonb(biz)->>'tz','Asia/Bishkek'),'DD.MM.YYYY HH24:MI'),
      coalesce(to_jsonb(biz)->>'tz','Asia/Bishkek'),
      left(coalesce(nullif(to_jsonb(s)->>('name_'||locale),''),to_jsonb(s)->>'name_ru',private.whatsapp_inbox_text(locale,'service')),60),left(coalesce(to_jsonb(st)->>'full_name',private.whatsapp_inbox_text(locale,'staff')),60),
      left(coalesce(to_jsonb(br)->>'name',private.whatsapp_inbox_text(locale,'branch')),60),left(coalesce(to_jsonb(br)->>'address',''),80)),E'\n' order by array_position(booking_ids,b.id))
      into list_text from public.bookings b
      left join public.businesses biz on biz.id=b.biz_id left join public.services s on s.id=b.service_id
      left join public.staff st on st.id=b.staff_id left join public.branches br on br.id=b.branch_id
      where b.id=any(booking_ids);
    if booking_count=0 then
      outcome:='no_active_bookings'; reply:=private.whatsapp_inbox_text(locale,'no_active_bookings');
    elsif item.command in ('remind','booking_info') then
      outcome:='booking_list'; reply:=private.whatsapp_inbox_text(locale,'list_head')||E'\n'||list_text||E'\n'||private.whatsapp_inbox_text(locale,'list_commands');
    elsif (item.booking_number is null and booking_count>1) or (item.booking_number is not null and item.booking_number not between 1 and booking_count) then
      outcome:='booking_choice_required'; reply:=private.whatsapp_inbox_text(locale,'choice_head')||E'\n'||list_text||E'\n'||private.whatsapp_inbox_text(locale,'choice_example');
    else
      booking_id:=booking_ids[coalesce(item.booking_number,1)];
      -- Booking/finance commands use staff -> booking lock order. Never invert it here.
      select staff_id into target_staff from public.bookings where id=booking_id;
      perform 1 from public.staff where id=target_staff for update;
      select * into target from public.bookings where id=booking_id for update;
      -- Recheck after acquiring the booking row lock: selection was a snapshot, not authorization.
      if not found or target.staff_id is distinct from target_staff or target.start_at<clock_timestamp() or target.status::text not in ('hold','confirmed','paid')
        or not coalesce(target.client_id=profile_id or (target.client_id is null and target.client_phone=item.sender),false) then
        outcome:='booking_changed'; reply:=private.whatsapp_inbox_text(locale,'booking_changed');
      elsif item.command='confirm' and target.status::text in ('confirmed','paid') then
        outcome:='already_confirmed'; reply:=private.whatsapp_inbox_text(locale,'already_confirmed');
      elsif item.command='cancel' and target.status::text='paid' then
        outcome:='paid_requires_review'; reply:=private.whatsapp_inbox_text(locale,'paid_requires_review');
      else
        if item.command='confirm' then
          perform public.confirm_booking(booking_id);
          if not exists(select 1 from public.bookings where id=booking_id and status::text in ('confirmed','paid')) then raise exception 'INBOX_TRANSITION_FAILED'; end if;
          outcome:='confirmed'; reply:=private.whatsapp_inbox_text(locale,'confirmed');
        elsif item.command='cancel' then
          begin
            perform public.cancel_booking(booking_id);
            if not exists(select 1 from public.bookings where id=booking_id and status::text='cancelled') then raise exception 'INBOX_TRANSITION_FAILED'; end if;
            outcome:='cancelled'; reply:=private.whatsapp_inbox_text(locale,'cancelled');
          exception when raise_exception then
            if sqlerrm='BOOKING_FINANCIAL_REVERSAL_REQUIRED' then
              outcome:='financial_reversal_required'; reply:=private.whatsapp_inbox_text(locale,'financial_reversal_required');
            else raise; end if;
          end;
        else raise exception 'INBOX_INVALID_INPUT'; end if;
      end if;
    end if;
  end if;
  -- Booking transition, its notification trigger, and immutable command/reply receipt share one commit.
  update public.whatsapp_inbox set command_receipt=jsonb_build_object('outcome',outcome,'booking_id',booking_id,'completed_at',clock_timestamp()),
    reply_payload=jsonb_build_object('messaging_product','whatsapp','recipient_type','individual','to',substring(item.sender from 2),'type','text','text',jsonb_build_object('body',reply))
    where id=p_id returning * into item;
  return jsonb_build_object('outcome',outcome,'payload',item.reply_payload);
end;
$function$;
revoke all on function public.process_whatsapp_inbox(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.process_whatsapp_inbox(uuid, uuid, text) to service_role;

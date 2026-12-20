-- B-005: the answers to WhatsApp commands («мои записи», «отмена 1») come in the person's language.
-- The language is the account's preferred_locale, else the client_locale of the person's latest booking, else Russian.
-- Only the texts and the service name change; which booking is found, confirmed or cancelled stays as it was.

create or replace function private.whatsapp_inbox_text(p_locale text, p_key text) returns text
    language sql immutable set search_path to 'pg_catalog' as $$
  select case p_locale when 'ky' then t.ky when 'en' then t.en else t.ru end from (values
    ('identity_ambiguous', 'Не удалось однозначно определить профиль. Откройте запись на сайте или обратитесь к администратору.',
      'Профилди так аныктоо мүмкүн болгон жок. Жазылууну сайттан ачыңыз же администраторго кайрылыңыз.',
      'We could not tell which profile is yours. Open the booking on the website or contact the administrator.'),
    ('media_ack', 'Сообщение получено. Для управления записью отправьте текст: помощь, напомни, подтвердить или отмена.',
      'Билдирүү келди. Жазылууну башкаруу үчүн текст жазыңыз: жардам, жазылууларым, ырастоо же жокко чыгаруу.',
      'Message received. To manage a booking, send a text: help, remind, confirm or cancel.'),
    ('help', 'Команды: «напомни» — записи; «подтвердить 1» — подтвердить; «отмена 1» — отменить; «помощь». Номер выбирается из текущего списка записей.',
      'Буйруктар: «жазылууларым» — жазылуулар; «ырастоо 1» — ырастоо; «жокко чыгаруу 1» — жокко чыгаруу; «жардам». Номер учурдагы жазылуулар тизмесинен алынат.',
      'Commands: "remind" - your bookings; "confirm 1" - confirm; "cancel 1" - cancel; "help". Take the number from the current list of bookings.'),
    ('no_active_bookings', 'Активных предстоящих записей не найдено. Проверьте запись на сайте.',
      'Алдыдагы активдүү жазылуулар табылган жок. Жазылууну сайттан текшериңиз.',
      'No upcoming bookings found. Check your booking on the website.'),
    ('list_head', 'Ваши ближайшие записи (не более 10):',
      'Жакынкы жазылууларыңыз (10дон ашык эмес):',
      'Your upcoming bookings (up to 10):'),
    ('list_commands', 'Команды: «подтвердить 1», «отмена 1», «помощь».',
      'Буйруктар: «ырастоо 1», «жокко чыгаруу 1», «жардам».',
      'Commands: "confirm 1", "cancel 1", "help".'),
    ('choice_head', 'Укажите номер из текущего списка:',
      'Учурдагы тизмеден номерди жазыңыз:',
      'Send a number from the current list:'),
    ('choice_example', 'Например: «подтвердить 1» или «отмена 1».',
      'Мисалы: «ырастоо 1» же «жокко чыгаруу 1».',
      'For example: "confirm 1" or "cancel 1".'),
    ('booking_changed', 'Запись изменилась. Запросите список командой «напомни» и проверьте запись на сайте.',
      'Жазылуу өзгөрдү. «Жазылууларым» деп жазып, тизмени алыңыз жана жазылууну сайттан текшериңиз.',
      'The booking has changed. Send "remind" for the list and check the booking on the website.'),
    ('already_confirmed', 'Запись уже подтверждена.',
      'Жазылуу мурунтан эле ырасталган.',
      'The booking is already confirmed.'),
    ('paid_requires_review', 'Для отмены оплаченной записи и проверки возврата обратитесь к администратору.',
      'Төлөнгөн жазылууну жокко чыгаруу жана акчаны кайтарууну текшерүү үчүн администраторго кайрылыңыз.',
      'To cancel a paid booking and check the refund, contact the administrator.'),
    ('confirmed', 'Запись подтверждена.',
      'Жазылуу ырасталды.',
      'The booking is confirmed.'),
    ('cancelled', 'Запись отменена.',
      'Жазылуу жокко чыгарылды.',
      'The booking is cancelled.'),
    ('financial_reversal_required', 'Для отмены этой записи требуется финансовая сверка. Обратитесь к администратору.',
      'Бул жазылууну жокко чыгаруу үчүн каржылык текшерүү керек. Администраторго кайрылыңыз.',
      'Cancelling this booking needs a financial check. Contact the administrator.'),
    ('service', 'услуга',
      'кызмат',
      'service'),
    ('staff', 'мастер',
      'мастер',
      'specialist'),
    ('branch', 'филиал',
      'филиал',
      'branch')
  ) t(key, ru, ky, en) where t.key = p_key;
$$;
revoke all on function private.whatsapp_inbox_text(text, text) from public, anon, authenticated, service_role;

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
  -- Lock matching profiles while establishing ownership; ambiguous duplicate phone records cannot select an identity.
  select count(*), (array_agg(p.id))[1] into profile_count,profile_id
    from (select id from public.profiles where phone=item.sender for share) p;
  -- The language of the person's account, else of their latest booking, else Russian.
  if profile_count=1 then
    select to_jsonb(p)->>'preferred_locale' into locale from public.profiles p where p.id=profile_id;
  end if;
  if locale is null and profile_count<=1 then
    select to_jsonb(b)->>'client_locale' into locale from public.bookings b
      where ((profile_id is not null and b.client_id=profile_id) or (profile_id is null and b.client_id is null and b.client_phone=item.sender))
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
    -- Match the signed sender to the current profile phone; phone-only fallback is restricted to actual guest rows.
    select array_agg(b.id order by b.start_at,b.id) into booking_ids from (
      select b.id,b.start_at from public.bookings b
      where ((profile_id is not null and b.client_id=profile_id) or (profile_id is null and b.client_id is null and b.client_phone=item.sender))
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
        or not ((profile_id is not null and target.client_id=profile_id) or
          (profile_id is null and target.client_id is null and target.client_phone=item.sender)) then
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

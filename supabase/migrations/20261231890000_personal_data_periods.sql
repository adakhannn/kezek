-- Every piece of personal data has a period, and the daily job erases it (DATA_RETENTION.md, 29 December 2026).
--
-- What was wrong: a dozen tables kept personal data for ever or until somebody used the same feature again. The Telegram chat a guest
-- opened for one visit, the number of a person in the live queue and with a review, the name a master typed into a line of a shift, the
-- buyer's name on a visit package, the fingerprints of who booked and who wrote to the chat, the texts in the journal of client notes, the
-- contacts in applications, errors in the money journal (their rows name clients like any other), finished messages to the team. The sign-in
-- service of Supabase never cleans its journal either: a line for every sign-in with the e-mail of the account. And an account deleted by the
-- platform (/admin/users) kept its reviews and the name, phone and e-mail in its visits, which a person's own deletion erases (B-113).
--
-- What changes:
--   * public.forget_client_traces, prune_service_rows, forget_old_journals and prune_auth_records: the daily job (/api/cron/data-retention)
--     calls them with the periods from dataRetentionCronService.ts. Each call is bounded, the next day takes the rest. Rows that only served a
--     message, a code or a repeat are deleted; in rows a business counts by (queue, chat, applications, journal of notes) only the person goes.
--   * anonymize_old_bookings_pii also takes the number in a review, the names in shift lines and on visit packages; a name that goes by its
--     period writes no row into the money journal. cleanup_old_finance_logs takes errors too.
--   * private.forget_account: one list of what goes with an account, for a person's own deletion and for a deletion by the platform. New in
--     it: names in the shift lines of their visits, chats of visits booked as a guest, the number in the queue, prepared messages and links
--     of their visits, the lists of clients in the weekly letters, the Telegram sign-in journal, contacts in their applications, reasons of
--     moderation and of earlier blocking. Their id in statistics goes the same day (forget_client_traces; until now only after a person's
--     own deletion, by a step of the site).
--   * A deletion by the platform is refused while the person has a visit ahead (USER_LIFECYCLE_UPCOMING, in the command and in the trigger of
--     the deletion itself), as a person's own deletion is: the salon would no longer know who is coming.
--   * business_client_delete_guest_data also deletes the guest's Telegram chat.
--   * analytics_events_bounded, the limit on the size of a row of statistics, is checked over the old rows too (on production none breaks it):
--     no old row can refuse to lose the id of its person.
--   * Two dead tables go: public.frontend_metrics (page timings with IP addresses, nothing has read or written it since the baseline) and
--     private.finance_review_fix_20261220 (old values of one correction, empty on production).
--
-- What stays on purpose: a reminder about a purchase that is not finished (without its row «просрочено» would be sent again), the command that
-- blocked a person while they are blocked, opt-outs from reminders, the acceptance of the contract (append-only, by hand after the contract),
-- the name typed into a line of a shift in the journal of shifts and cash, for the year of that journal (decision of 12 December 2026).
--
-- ORDER: this migration first, then the site: the page about personal data promises these periods from its release, and the new job reports a
-- function it does not find as a failed step. The site before this migration calls none of the new functions; the one new refusal
-- (USER_LIFECYCLE_UPCOMING) it shows as a result that is not confirmed, and nothing is deleted.
-- Rollback: drop the four new functions; put back finalize_due_account_deletions, prepare_user_lifecycle, commit_user_lifecycle,
--   business_client_delete_guest_data, anonymize_old_bookings_pii, log_shift_items_trigger and cleanup_old_finance_logs from
--   supabase/generated/function-definitions.sql of the commit before, then drop private.forget_account. Erased data does not come back.
-- Tests: scripts/sql/probe-personal-data-periods.sql (whole database, rolled back), scripts/test-business-client-card-isolated.cjs,
--   scripts/test-user-lifecycle-isolated.cjs, scripts/test-analytics-ingest-guards-isolated.cjs, scripts/booking-events-checks.sql.
begin;

-- A busy second fails here and is tried again: nobody waits behind this migration for longer.
set local lock_timeout = '3s';

-- What goes with an account ----------------------------------------------------------------------------------------------------------------

create function private.forget_account(p_user_id uuid)
returns void
language plpgsql
set search_path = pg_catalog, public
as $$
declare
    v_marker constant text := 'Удалённый пользователь';
    v_telegram bigint;
    v_biz uuid;
begin
    -- The salons' notes about this person go, their cards are anonymised (20261228100000).
    perform private.client_card_forget_account(p_user_id);

    -- While the bookings still name the account: the name a master typed into a line of a shift, closed shifts too
    -- (lock_shift_for_item_write lets exactly this change through while the flag names the business), the chat of a visit
    -- booked as a guest, the number in the queue.
    for v_biz in
        select distinct b.biz_id
          from public.bookings b
          join public.staff_shift_items i on i.booking_id = b.id
         where b.client_id = p_user_id and i.client_name is not null and i.client_name <> v_marker
    loop
        perform set_config('kezek.client_data_erasure', v_biz::text, true);
        update public.staff_shift_items i set client_name = v_marker
          from public.bookings b
         where b.id = i.booking_id and b.client_id = p_user_id and b.biz_id = v_biz
           and i.client_name is not null and i.client_name <> v_marker;
    end loop;
    perform set_config('kezek.client_data_erasure', '', true);
    delete from public.booking_guest_telegram t
     using public.bookings b
     where b.id = t.booking_id and b.client_id = p_user_id;
    update public.walk_in_queue_entries e set client_phone_e164 = null
     where e.client_id = p_user_id and e.client_phone_e164 is not null;

    -- Prepared messages about their visits name them: the texts go, one that waited for another attempt is over (the rule of
    -- business_client_delete_guest_data). A message nobody has prepared yet holds no name and goes out without it, so the salon still
    -- learns of a visit cancelled a minute ago. One a worker is sending right now is left to finish, its text goes after 30 days.
    with prepared as (
        select o.id from public.booking_notification_outbox o
          join public.bookings b on b.id = o.booking_id
         where b.client_id = p_user_id and (o.status <> 'processing' or o.lease_until <= now())
           and exists (select 1 from public.booking_notification_deliveries d where d.event_id = o.id)
         for update of o skip locked
    ), dropped as (
        delete from public.booking_notification_deliveries d using prepared where d.event_id = prepared.id
    )
    update public.booking_notification_outbox o
       set payloads_pruned_at = now(),
           status = case when o.status in ('pending', 'processing') then 'obsolete' else o.status end,
           completed_at = coalesce(o.completed_at, now()),
           last_error_code = case when o.status in ('pending', 'processing') then 'client_data_deleted' else o.last_error_code end,
           lease_token = null, lease_until = null
      from prepared where o.id = prepared.id;
    -- Links to a review and to a new visit: they open the visit without a sign-in.
    delete from public.review_request_tokens t using public.bookings b where b.id = t.booking_id and b.client_id = p_user_id;
    delete from public.return_reminder_tokens t using public.bookings b where b.id = t.booking_id and b.client_id = p_user_id;
    -- The weekly letters of those salons list by name who has not come for long (weekly_digest_forget_client, whose guard lets only the
    -- server in: here the sign-in service may be the one deleting).
    update public.weekly_digests d set data = jsonb_set(d.data, '{lapsed,clients}', '[]'::jsonb), updated_at = now()
     where d.biz_id in (select b.biz_id from public.bookings b where b.client_id = p_user_id)
       and jsonb_typeof(d.data #> '{lapsed,clients}') = 'array' and jsonb_array_length(d.data #> '{lapsed,clients}') > 0;

    select p.telegram_id into v_telegram from public.profiles p where p.id = p_user_id;
    delete from public.telegram_auth_audit_log l where l.user_id = p_user_id or l.telegram_id = v_telegram;

    -- Their applications to connect a business keep the decision and lose the contacts; applications for a role go with the account.
    update public.business_registration_applications a
       set contact_name = '', phone = '', email = null, comment = null, directory_links = '{}'::jsonb, review_note = null
     where a.applicant_user_id = p_user_id;
    update public.application_moderation_actions m set reason = null
     where m.target_user_id = p_user_id and m.reason is not null;
    update public.promotion_use_reverts r set client_id = null where r.client_id = p_user_id;
    -- Earlier blocking by the platform. A command in progress is this deletion itself, its receipt is still to be read.
    delete from public.user_lifecycle_commands c where c.user_id = p_user_id and c.completed;

    delete from public.reviews rv where rv.client_id = p_user_id;
    update public.bookings b
       set client_id = null, client_name = v_marker, client_email = null, client_phone = null
     where b.client_id = p_user_id;
end;
$$;
revoke all on function private.forget_account(uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.finalize_due_account_deletions(batch_limit integer DEFAULT 50)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
declare
    request_row record;
    completed_count integer := 0;
    has_blocker boolean;
begin
    for request_row in
        select user_id
        from public.account_deletion_requests
        where status = 'pending' and scheduled_for <= now()
        order by scheduled_for
        limit greatest(1, least(batch_limit, 200))
        for update skip locked
    loop
        select
            exists(select 1 from public.businesses where owner_id = request_row.user_id)
            or exists(select 1 from public.staff where user_id = request_row.user_id)
            or exists(select 1 from public.user_roles where user_id = request_row.user_id)
            or exists(select 1 from public.user_global_roles where user_id = request_row.user_id)
            or exists(select 1 from public.super_admins_legacy where user_id = request_row.user_id)
            or exists(
                select 1 from public.bookings
                where client_id = request_row.user_id
                  and status in ('hold', 'confirmed', 'paid')
                  and start_at >= now()
            )
        into has_blocker;

        if has_blocker then
            update public.account_deletion_requests
            set status = 'blocked', updated_at = now()
            where user_id = request_row.user_id;
            continue;
        end if;

        -- Before the phone, the Telegram id and the auth user are wiped below.
        perform private.forget_account(request_row.user_id);

        delete from public.user_current_business where user_id = request_row.user_id;
        delete from public.profiles where id = request_row.user_id;
        delete from auth.users where id = request_row.user_id;

        update public.account_deletion_requests
        set status = 'completed', completed_at = now(), updated_at = now()
        where user_id = request_row.user_id;
        completed_count := completed_count + 1;
    end loop;

    return completed_count;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.prepare_user_lifecycle(p_actor_id uuid, p_user_id uuid, p_action text, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET lock_timeout TO '5s'
AS $function$
declare c public.user_lifecycle_commands;
begin
  if coalesce(nullif(current_setting('role',true),'none'),session_user) not in ('service_role','postgres','supabase_admin') then
    raise exception 'USER_LIFECYCLE_SERVICE_ONLY' using errcode='42501';
  end if;
  if p_actor_id is null or p_user_id is null or p_action is null or p_action not in ('block','unblock','delete') or length(p_reason)>500 then
    raise exception 'USER_LIFECYCLE_INVALID_INPUT' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(184207,1);
  if not exists(select 1 from auth.users where id=p_actor_id and coalesce(banned_until,now())<=now())
    or exists(select 1 from public.user_suspensions where user_id=p_actor_id)
    or not public.finance_is_platform_admin(p_actor_id) then
    raise exception 'USER_LIFECYCLE_FORBIDDEN' using errcode='42501';
  end if;
  if p_actor_id=p_user_id then raise exception 'USER_LIFECYCLE_SELF' using errcode='22023'; end if;
  -- The salon would no longer know who is coming: such a visit is cancelled first, as before a person's own deletion (20261231890000).
  -- Asked on every attempt: a visit may have appeared after a command that did not finish.
  if p_action='delete' and exists(select 1 from public.bookings where client_id=p_user_id and status in ('hold','confirmed') and end_at>now()) then
    raise exception 'USER_LIFECYCLE_UPCOMING' using errcode='P0001';
  end if;
  select * into c from public.user_lifecycle_commands where user_id=p_user_id for update;
  if found and c.action=p_action and c.reason is not distinct from p_reason then
    -- Another verified administrator can recover an unfinished command after
    -- its original actor loses access. The operation identity stays unchanged.
    if not c.completed then update public.user_lifecycle_commands set actor_id=p_actor_id where user_id=p_user_id; end if;
    return jsonb_build_object('commandId',c.command_id,'completed',c.completed,'action',c.action);
  end if;
  if c.user_id is not null and not c.completed then raise exception 'USER_LIFECYCLE_PENDING' using errcode='P0001'; end if;
  if not exists(select 1 from auth.users where id=p_user_id) then raise exception 'USER_LIFECYCLE_NOT_FOUND' using errcode='P0002'; end if;
  if public.finance_is_platform_admin(p_user_id) then raise exception 'USER_LIFECYCLE_PROTECTED' using errcode='P0001'; end if;
  if p_action='delete' and exists(select 1 from public.businesses where owner_id=p_user_id) then
    raise exception 'USER_LIFECYCLE_OWNER' using errcode='P0001';
  end if;
  insert into public.user_lifecycle_commands(user_id,actor_id,action,reason)
    values(p_user_id,p_actor_id,p_action,p_reason)
    on conflict(user_id) do update set command_id=gen_random_uuid(),actor_id=excluded.actor_id,
      action=excluded.action,reason=excluded.reason,completed=false,created_at=now(),completed_at=null returning * into c;
  return jsonb_build_object('commandId',c.command_id,'completed',false,'action',c.action);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.commit_user_lifecycle()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET lock_timeout TO '5s'
AS $function$
declare c public.user_lifecycle_commands; marker text;
begin
  -- Auth updates app_metadata before banned_until, in the same transaction.
  -- Metadata alone must never complete a command.
  if tg_op='UPDATE' then
    marker:=new.raw_app_meta_data->>'kezek_lifecycle_command';
    if tg_argv[0]='metadata' and marker is not distinct from (old.raw_app_meta_data->>'kezek_lifecycle_command') then return new; end if;
  end if;
  perform pg_advisory_xact_lock(184207,1);
  select * into c from public.user_lifecycle_commands where user_id=old.id for update;
  -- The existing service-only retention command has its own durable, due
  -- self-deletion request. Preserve that path, with blockers rechecked at the
  -- actual Auth DELETE (not just before its earlier anonymization statements).
  if tg_op='DELETE' and (c.user_id is null or c.completed)
    and coalesce(nullif(current_setting('role',true),'none'),session_user) in ('service_role','postgres','supabase_admin') then
    perform 1 from public.account_deletion_requests where user_id=old.id
      and status='pending' and scheduled_for<=now() for update;
    if found then
      if public.finance_is_platform_admin(old.id)
        or exists(select 1 from public.businesses where owner_id=old.id)
        or exists(select 1 from public.staff where user_id=old.id)
        or exists(select 1 from public.user_roles where user_id=old.id)
        or exists(select 1 from public.user_global_roles where user_id=old.id)
        or exists(select 1 from public.branch_admins where user_id=old.id)
        or exists(select 1 from public.bookings where client_id=old.id and status in ('hold','confirmed','paid') and start_at>=now()) then
        raise exception 'USER_LIFECYCLE_DELETION_BLOCKED';
      end if;
      return old;
    end if;
  end if;
  if c.user_id is null or c.completed or (tg_op='DELETE' and c.action<>'delete')
    or (tg_op='UPDATE' and (c.action='delete' or marker is distinct from c.command_id::text)) then
    raise exception 'USER_LIFECYCLE_COMMAND_REQUIRED';
  end if;
  if not exists(select 1 from auth.users where id=c.actor_id and coalesce(banned_until,now())<=now())
    or exists(select 1 from public.user_suspensions where user_id=c.actor_id)
    or not public.finance_is_platform_admin(c.actor_id) then raise exception 'USER_LIFECYCLE_FORBIDDEN'; end if;
  if c.actor_id=old.id or public.finance_is_platform_admin(old.id) then raise exception 'USER_LIFECYCLE_PROTECTED'; end if;
  if tg_op='DELETE' then
    if exists(select 1 from public.businesses where owner_id=old.id) then raise exception 'USER_LIFECYCLE_OWNER'; end if;
    if exists(select 1 from public.bookings where client_id=old.id and status in ('hold','confirmed') and end_at>now()) then
      raise exception 'USER_LIFECYCLE_UPCOMING';
    end if;
    -- FK SET NULL preserves staff, bookings and finance history. No profile or
    -- role is removed unless the Auth DELETE transaction itself succeeds.
    delete from public.branch_admins where user_id=old.id;
    update public.staff set is_active=false where user_id=old.id;
    -- What a person's own deletion erases goes here too (20261231890000).
    perform private.forget_account(old.id);
  else
    if tg_argv[0]='metadata' then return new; end if;
    if (c.action='block') is distinct from coalesce(new.banned_until>now(),false) then raise exception 'USER_LIFECYCLE_STATE_MISMATCH'; end if;
    if c.action='block' then
      insert into public.user_suspensions(user_id,reason,created_by) values(old.id,c.reason,c.actor_id)
        on conflict(user_id) do update set reason=excluded.reason,created_by=excluded.created_by,created_at=now();
      -- Auth v2.180 Ban does not revoke sessions. Delete only this user's sessions;
      -- refresh tokens linked to them cascade. This runs inside the ban transaction.
      delete from auth.refresh_tokens where user_id=old.id::text;
      delete from auth.sessions where user_id=old.id;
    else
      delete from public.user_suspensions where user_id=old.id;
    end if;
  end if;
  update public.user_lifecycle_commands set completed=true,completed_at=now() where user_id=old.id;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.business_client_delete_guest_data(p_biz_id uuid, p_key text, p_confirm_last4 text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_actor uuid := auth.uid();
    v_key text := btrim(coalesce(p_key, ''));
    v_confirm text := btrim(coalesce(p_confirm_last4, ''));
    v_marker constant text := 'Удалённый пользователь';
    v_r record;
    v_root_row uuid;
    v_cards uuid[];
    v_bookings integer := 0;
    v_reviews integer := 0;
    v_queue integer := 0;
    v_notes integer := 0;
begin
    if p_biz_id is null
       or not (coalesce(auth.role(), '') = 'service_role'
               or coalesce(public.finance_can_manage_business(v_actor, p_biz_id), false)) then
        raise exception 'CLIENT_CARD_FORBIDDEN' using errcode = '42501';
    end if;
    if v_confirm !~ '^[0-9]{4}$' then
        raise exception 'CLIENT_DELETE_CONFIRM_MISMATCH' using errcode = '22023';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('business_client_merge:' || p_biz_id::text, 0));

    begin
        select r.o_account, r.o_phone, r.o_canonical, r.o_ids, r.o_rows, r.o_phones into v_r
          from private.client_card_resolve(p_biz_id, v_key) r;
    exception when sqlstate 'P0002' then
        -- already deleted (no booking carries the phone any more): nothing left to do
        if v_key ~ '^p:\+[1-9][0-9]{7,14}$' and right(v_key, 4) = v_confirm then
            return jsonb_build_object('bookings', 0, 'reviews', 0, 'queue', 0, 'notes', 0);
        end if;
        raise;
    end;
    if v_r.o_account is not null then
        raise exception 'CLIENT_DELETE_NOT_GUEST' using errcode = 'P0001';
    end if;
    if right(v_r.o_phone, 4) <> v_confirm then
        raise exception 'CLIENT_DELETE_CONFIRM_MISMATCH' using errcode = '22023';
    end if;
    -- Lead decision A: not while the guest (root or a merged phone) still has a visit ahead here; cancel it first.
    if exists (select 1 from public.bookings b
                where b.id = any (v_r.o_ids) and b.status in ('hold', 'confirmed') and b.start_at > now()) then
        raise exception 'CLIENT_DELETE_HAS_UPCOMING' using errcode = 'P0001';
    end if;

    -- the journal row needs the root card
    insert into public.business_clients (biz_id, phone_e164, created_by)
    values (p_biz_id, v_r.o_phone, v_actor)
    on conflict (biz_id, phone_e164) where client_id is null and phone_e164 is not null do nothing;
    select c.id into v_root_row
      from public.business_clients c
     where c.biz_id = p_biz_id and c.client_id is null and c.anonymized_at is null and c.phone_e164 = v_r.o_phone;
    v_cards := array(select distinct x from unnest(v_r.o_rows || v_root_row) x where x is not null);

    select count(*)::integer into v_notes
      from public.business_client_notes n
     where n.business_client_id = any (v_cards) and n.deleted_at is null;

    update public.bookings b
       set client_name = v_marker, client_phone = null, client_email = null
     where b.id = any (v_r.o_ids) and b.client_id is null;
    get diagnostics v_bookings = row_count;

    update public.reviews rv
       set guest_phone = null
     where rv.booking_id = any (v_r.o_ids) and rv.client_id is null and rv.guest_phone is not null;
    get diagnostics v_reviews = row_count;

    update public.walk_in_queue_entries e
       set client_phone_e164 = null
     where e.biz_id = p_biz_id and e.client_phone_e164 = any (v_r.o_phones);
    get diagnostics v_queue = row_count;

    -- Unsent messages of those bookings (lead decision B): events not under a live worker lease lose their prepared
    -- payloads (prune_booking_notifications' rule) and a queued one becomes obsolete. A sent event keeps its row (no
    -- payload). An event a worker holds right now (lease <= 300 s) is left to finish; the 30-day prune removes it.
    with ev as (
        select o.id from public.booking_notification_outbox o
         where o.booking_id = any (v_r.o_ids)
           and o.payloads_pruned_at is null
           and (o.status <> 'processing' or o.lease_until <= now())
         for update skip locked
    ), dropped as (
        delete from public.booking_notification_deliveries d using ev where d.event_id = ev.id
    )
    update public.booking_notification_outbox o
       set payloads_pruned_at = now(),
           status = case when o.status in ('pending', 'processing') then 'obsolete' else o.status end,
           completed_at = coalesce(o.completed_at, now()),
           last_error_code = case when o.status in ('pending', 'processing') then 'client_data_deleted' else o.last_error_code end,
           lease_token = null, lease_until = null
      from ev where o.id = ev.id;
    -- Review and return-reminder links of those bookings stop working (they would show the booking and invite a review
    -- that can no longer be attributed). The opt-out lists stay: they are the person's own «do not contact» choice.
    delete from public.review_request_tokens t where t.booking_id = any (v_r.o_ids);
    delete from public.return_reminder_tokens t where t.booking_id = any (v_r.o_ids);
    -- The Telegram chat the guest opened for a visit (20261231890000).
    delete from public.booking_guest_telegram t where t.booking_id = any (v_r.o_ids);

    -- Shift lines of those bookings keep their money and lose the typed name, closed shifts included. The item
    -- triggers honour a transaction-local flag naming this business (lock_shift_for_item_write lets exactly this
    -- change through without the closed-shift check; log_shift_items_trigger logs it without the old name), so no
    -- trigger is switched off and no table lock is taken. Open shifts get their ledger revision bumped by the lock
    -- trigger so a stale draft cannot write the name back. Earlier finance log rows keep their text (accounting).
    perform set_config('kezek.client_data_erasure', p_biz_id::text, true);
    update public.staff_shift_items i
       set client_name = v_marker
     where i.booking_id = any (v_r.o_ids) and i.client_name is distinct from v_marker;
    perform set_config('kezek.client_data_erasure', '', true);

    -- the cards: notes deleted, journal texts and masked phones erased, phone and merge cleared
    delete from public.business_client_notes n where n.business_client_id = any (v_cards);
    update public.business_client_audit a
       set before_body = null, after_body = null, other_masked_phone = null
     where a.business_client_id = any (v_cards)
       and (a.before_body is not null or a.after_body is not null or a.other_masked_phone is not null);
    update public.business_clients c
       set anonymized_at = now(), client_id = null, phone_e164 = null,
           merged_into_id = null, merged_at = null, merged_by = null
     where c.id = any (v_cards);
    insert into public.business_client_audit (biz_id, business_client_id, actor_user_id, action)
    values (p_biz_id, v_root_row, v_actor, 'guest_data_deleted');

    return jsonb_build_object('bookings', v_bookings, 'reviews', v_reviews, 'queue', v_queue, 'notes', v_notes);
end;
$function$
;

-- Periods the daily job already had --------------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.log_shift_items_trigger()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
declare
    v_shift_record record;
    v_operation_type text;
    v_message text;
begin
    -- Получаем информацию о смене
    select staff_id, biz_id, shift_date, id
    into v_shift_record
    from public.staff_shifts
    where id = coalesce(new.shift_id, old.shift_id);
    
    if v_shift_record is null then
        return coalesce(new, old);
    end if;
    
    -- Определяем тип операции
    if tg_op = 'INSERT' then
        v_operation_type := 'item_create';
        v_message := format('Создана позиция смены: клиент "%s", услуга "%s", сумма %s', 
            coalesce(new.client_name, 'не указан'),
            coalesce(new.service_name, 'не указана'),
            new.service_amount
        );
        
        perform public.log_finance_operation(
            v_shift_record.staff_id,
            v_shift_record.biz_id,
            v_operation_type,
            v_message,
            'info',
            v_shift_record.id,
            v_shift_record.shift_date,
            jsonb_build_object(
                'item_id', new.id,
                'client_name', new.client_name,
                'service_name', new.service_name,
                'service_amount', new.service_amount,
                'consumables_amount', new.consumables_amount,
                'booking_id', new.booking_id
            ),
            null, -- before_data
            jsonb_build_object(
                'id', new.id,
                'client_name', new.client_name,
                'service_amount', new.service_amount
            ) -- after_data
        );
    elsif tg_op = 'DELETE' then
        v_operation_type := 'item_delete';
        v_message := format('Удалена позиция смены: клиент "%s", услуга "%s", сумма %s', 
            coalesce(old.client_name, 'не указан'),
            coalesce(old.service_name, 'не указана'),
            old.service_amount
        );
        
        perform public.log_finance_operation(
            v_shift_record.staff_id,
            v_shift_record.biz_id,
            v_operation_type,
            v_message,
            'info',
            v_shift_record.id,
            v_shift_record.shift_date,
            jsonb_build_object(
                'item_id', old.id,
                'client_name', old.client_name,
                'service_name', old.service_name,
                'service_amount', old.service_amount
            ),
            jsonb_build_object(
                'id', old.id,
                'client_name', old.client_name,
                'service_amount', old.service_amount
            ), -- before_data
            null -- after_data
        );
    elsif tg_op = 'UPDATE' and new.client_name = 'Удалённый пользователь'
          and current_setting('kezek.client_data_erasure', true) = v_shift_record.biz_id::text
          and (to_jsonb(new) - 'client_name') = (to_jsonb(old) - 'client_name') then
        -- A name that goes by its period (anonymize_old_bookings_pii) is nobody's operation with money: no row about it.
        if current_setting('kezek.client_data_erasure_reason', true) = 'period' then
            return new;
        end if;
        -- Client card step 3: a guest's data deletion is logged without the name it removes.
        perform public.log_finance_operation(
            v_shift_record.staff_id,
            v_shift_record.biz_id,
            'item_update',
            'Обновлена позиция смены: данные клиента удалены по его запросу',
            'info',
            v_shift_record.id,
            v_shift_record.shift_date,
            jsonb_build_object('item_id', new.id, 'booking_id', new.booking_id, 'client_data_erased', true),
            jsonb_build_object('id', old.id, 'service_amount', old.service_amount),
            jsonb_build_object('id', new.id, 'service_amount', new.service_amount)
        );
    elsif tg_op = 'UPDATE' then
        v_operation_type := 'item_update';
        v_message := format('Обновлена позиция смены: клиент "%s"', 
            coalesce(new.client_name, 'не указан')
        );
        
        perform public.log_finance_operation(
            v_shift_record.staff_id,
            v_shift_record.biz_id,
            v_operation_type,
            v_message,
            'info',
            v_shift_record.id,
            v_shift_record.shift_date,
            jsonb_build_object(
                'item_id', new.id,
                'changes', jsonb_build_object(
                    'client_name', jsonb_build_object('old', old.client_name, 'new', new.client_name),
                    'service_name', jsonb_build_object('old', old.service_name, 'new', new.service_name),
                    'service_amount', jsonb_build_object('old', old.service_amount, 'new', new.service_amount),
                    'consumables_amount', jsonb_build_object('old', old.consumables_amount, 'new', new.consumables_amount)
                )
            ),
            jsonb_build_object(
                'id', old.id,
                'client_name', old.client_name,
                'service_amount', old.service_amount
            ), -- before_data
            jsonb_build_object(
                'id', new.id,
                'client_name', new.client_name,
                'service_amount', new.service_amount
            ) -- after_data
        );
    end if;
    
    return coalesce(new, old);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.anonymize_old_bookings_pii(p_older_than_days integer DEFAULT 2555)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_updated_count integer;
    v_before timestamptz := now() - make_interval(days => p_older_than_days);
    v_marker constant text := 'Удалённый пользователь';
    v_biz uuid;
begin
    update public.bookings
    set
        client_name = case when trim(coalesce(client_name, '')) <> '' then 'Anonymized' else client_name end,
        client_phone = null,
        client_email = null,
        client_note = null
    where start_at < v_before
      -- A row already without a name is not written again every day.
      and (nullif(btrim(client_name), '') not in ('Anonymized', v_marker)
           or client_phone is not null or client_email is not null or client_note is not null);
    get diagnostics v_updated_count = row_count;
    -- Typed cancellation reasons of the same age, bookings of accounts without a typed name included (20261231160000).
    update public.booking_events e set reason_text = null
      from public.bookings b
     where b.id = e.booking_id and e.reason_text is not null
       and b.start_at < v_before;
    -- What a master typed in «Не смогу принять» (20261231200000).
    update public.booking_cancel_requests r set reason_text = null
      from public.bookings b
     where b.id = r.booking_id and r.reason_text is not null
       and b.start_at < v_before;
    -- The number a guest left with a review (20261231890000).
    update public.reviews rv set guest_phone = null
      from public.bookings b
     where b.id = rv.booking_id and rv.guest_phone is not null and b.start_at < v_before;
    -- The name a master typed into a line of a shift, lines without a booking too. Closed shifts let exactly this change
    -- through while the flag names their business (lock_shift_for_item_write); the money of the line stays.
    perform set_config('kezek.client_data_erasure_reason', 'period', true);
    for v_biz in
        select distinct s.biz_id
          from public.staff_shift_items i
          join public.staff_shifts s on s.id = i.shift_id
         where s.shift_date < v_before::date and i.client_name is not null and i.client_name <> v_marker
    loop
        perform set_config('kezek.client_data_erasure', v_biz::text, true);
        update public.staff_shift_items i set client_name = v_marker
          from public.staff_shifts s
         where s.id = i.shift_id and s.biz_id = v_biz and s.shift_date < v_before::date
           and i.client_name is not null and i.client_name <> v_marker;
    end loop;
    perform set_config('kezek.client_data_erasure', '', true), set_config('kezek.client_data_erasure_reason', '', true);
    -- The buyer's name on a sold visit package.
    update public.client_visit_packages p set client_name = null
     where p.client_name is not null and p.purchased_at < v_before;
    -- Client card notes (20261228100000): a guest card whose phone is on no guest booking of its business any more.
    perform private.client_card_forget_lapsed_guests();
    return v_updated_count;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.cleanup_old_finance_logs(p_keep_days integer DEFAULT 90)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_deleted_count integer;
begin
    -- Errors too (20261231890000): their rows name clients like any other.
    delete from public.staff_finance_operation_logs
    where created_at < timezone('utc'::text, now()) - (p_keep_days || ' days')::interval;
    get diagnostics v_deleted_count = row_count;
    return v_deleted_count;
end;
$function$
;

-- Periods nothing kept ---------------------------------------------------------------------------------------------------------------------

-- The limit of 18 November 2026 was put on new rows only; an old row beyond it would refuse any change and stop the whole call below.
alter table public.analytics_events validate constraint analytics_events_bounded;

create function public.forget_client_traces(p_contact_days integer, p_receipt_days integer, p_limit integer default 5000)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
    v_total integer := 0;
    v_count integer;
begin
    -- The limits of the chat count the current month, and a draft asks for its receipt within 30 days.
    if coalesce(p_contact_days, 0) not between 1 and 3650 or coalesce(p_receipt_days, 0) not between 45 and 3650
       or coalesce(p_limit, 0) not between 1 and 20000 then
        raise exception using errcode = '22023', message = 'RETENTION_ARGUMENT_INVALID';
    end if;

    -- The Telegram chat a guest opened for one visit: it carries the messages about that visit only.
    delete from public.booking_guest_telegram
     where booking_id in (select t.booking_id from public.booking_guest_telegram t
                            join public.bookings b on b.id = t.booking_id
                           where b.end_at < now() - make_interval(days => p_contact_days)
                           limit p_limit for update of t skip locked);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;

    -- The number of a person in the live queue: nothing reads it once the entry is closed.
    update public.walk_in_queue_entries set client_phone_e164 = null
     where id in (select e.id from public.walk_in_queue_entries e
                   where e.client_phone_e164 is not null and e.closed_at < now() - make_interval(days => p_contact_days)
                   limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;

    -- Who wrote to the chat of a business: an account, or the irreversible key of a guest. The message and its cost stay counted.
    update public.client_assistant_usage set client_id = null, phone_hash = null, guest_hash = null
     where id in (select u.id from public.client_assistant_usage u
                   where u.created_at < now() - make_interval(days => p_receipt_days)
                     and (u.client_id is not null or u.phone_hash is not null or u.guest_hash is not null)
                   limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;

    -- Receipts that keep a repeated request from becoming a second booking: each holds a fingerprint of who booked.
    delete from public.booking_creation_requests
     where request_id in (select r.request_id from public.booking_creation_requests r
                           where r.created_at < now() - make_interval(days => p_receipt_days)
                           limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;

    -- Events of an account that is gone, whoever deleted it (no key to auth.users here): the event stays counted, the id goes.
    update public.analytics_events set client_id = null
     where id in (select e.id from public.analytics_events e
                   where e.client_id is not null and not exists (select 1 from auth.users u where u.id = e.client_id)
                   limit p_limit for update of e skip locked);
    get diagnostics v_count = row_count;
    return v_total + v_count;
end;
$$;

create function public.prune_service_rows(p_days integer, p_limit integer default 5000)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
    v_before timestamptz;
    v_total integer := 0;
    v_count integer;
begin
    if coalesce(p_days, 0) not between 1 and 3650 or coalesce(p_limit, 0) not between 1 and 20000 then
        raise exception using errcode = '22023', message = 'RETENTION_ARGUMENT_INVALID';
    end if;
    v_before := now() - make_interval(days => p_days);

    -- Finished messages to the team.
    delete from public.shift_notification_outbox
     where id in (select o.id from public.shift_notification_outbox o
                   where o.status in ('sent', 'skipped', 'failed') and o.updated_at < v_before
                   limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;
    delete from public.day_off_notification_outbox
     where id in (select o.id from public.day_off_notification_outbox o
                   where o.status in ('sent', 'skipped', 'failed') and o.updated_at < v_before
                   limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;
    -- enqueue_supply_reminders() sends «просрочено» again when its row is gone, so a purchase keeps its rows until it is finished.
    delete from public.supply_notification_outbox
     where id in (select o.id from public.supply_notification_outbox o
                   where o.status in ('sent', 'skipped', 'failed') and o.updated_at < v_before
                     and not exists (select 1 from public.supply_rounds r where r.id = o.round_id and r.status <> 'done')
                   limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;

    -- Marks of codes sent to WhatsApp (the last digits of a number) and the first, unused inbox of WhatsApp.
    delete from public.whatsapp_code_sends
     where id in (select s.id from public.whatsapp_code_sends s where s.created_at < v_before limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;
    delete from public.whatsapp_messages
     where id in (select m.id from public.whatsapp_messages m where m.created_at < v_before limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;

    -- Blocks on new applications that ended (they name an account or a number).
    delete from public.application_submission_blocks
     where id in (select b.id from public.application_submission_blocks b
                   where least(b.blocked_until, b.released_at) < v_before
                   limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;

    -- The tablet at the reception cleans these itself, but only while it is in use: the same periods here.
    delete from public.desk_visits
     where id in (select v.id from public.desk_visits v where v.opened_at < now() - interval '1 day' limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;
    delete from public.desk_unlocks
     where id in (select u.id from public.desk_unlocks u where u.requested_at < now() - interval '180 days' limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;

    -- Attempts to sign in that ran out a day ago: Telegram on the site, Yandex, the way from the browser into the app.
    delete from public.telegram_web_login_attempts
     where token_hash in (select t.token_hash from public.telegram_web_login_attempts t
                           where t.expires_at < now() - interval '1 day' limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;
    delete from public.yandex_oauth_states
     where state_hash in (select y.state_hash from public.yandex_oauth_states y
                           where y.expires_at < now() - interval '1 day' limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;
    delete from public.mobile_session_grants
     where code_hash in (select g.code_hash from public.mobile_session_grants g
                          where g.expires_at < now() - interval '1 day' limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    return v_total + v_count;
end;
$$;

create function public.forget_old_journals(p_days integer, p_limit integer default 5000)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
    v_before timestamptz;
    v_total integer := 0;
    v_count integer;
begin
    if coalesce(p_days, 0) not between 30 and 3650 or coalesce(p_limit, 0) not between 1 and 20000 then
        raise exception using errcode = '22023', message = 'RETENTION_ARGUMENT_INVALID';
    end if;
    v_before := now() - make_interval(days => p_days);

    -- The journal of client notes keeps who did what and when; what was written and the ends of numbers go (client_card_audit_guard
    -- lets exactly this change through).
    update public.business_client_audit set before_body = null, after_body = null, other_masked_phone = null
     where id in (select a.id from public.business_client_audit a
                   where a.at < v_before and (a.before_body is not null or a.after_body is not null or a.other_masked_phone is not null)
                   limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;
    -- Notes a business deleted.
    delete from public.business_client_notes
     where id in (select n.id from public.business_client_notes n where n.deleted_at < v_before limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;

    -- An administrator opened a number or added a client. Who was given the rights and when stays.
    delete from public.business_admin_log
     where id in (select l.id from public.business_admin_log l
                   where l.action in ('phone', 'client_added', 'client_known') and l.created_at < v_before
                   limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;

    delete from public.telegram_auth_audit_log
     where id in (select l.id from public.telegram_auth_audit_log l where l.created_at < v_before limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;

    -- Applications keep the name of the business, the decision and its date.
    update public.business_registration_applications
       set contact_name = '', phone = '', email = null, comment = null, directory_links = '{}'::jsonb, review_note = null
     where id in (select a.id from public.business_registration_applications a
                   where greatest(a.created_at, a.updated_at, a.reviewed_at) < v_before
                     and (a.contact_name <> '' or a.phone <> '' or a.email is not null or a.comment is not null
                          or a.directory_links <> '{}'::jsonb or a.review_note is not null)
                   limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;
    update public.business_role_applications
       set applicant_name = null, applicant_email = null, applicant_phone = null, message = null, evidence_links = '{}'::jsonb,
           review_note = null
     where id in (select a.id from public.business_role_applications a
                   where greatest(a.created_at, a.updated_at, a.reviewed_at) < v_before
                     and (a.applicant_name is not null or a.applicant_email is not null or a.applicant_phone is not null
                          or a.message is not null or a.evidence_links <> '{}'::jsonb or a.review_note is not null)
                   limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;
    delete from public.application_moderation_actions
     where id in (select m.id from public.application_moderation_actions m where m.created_at < v_before limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;

    -- Commands of the platform (block, unblock, delete) with their reasons. While a person is blocked, the command stays.
    delete from public.user_lifecycle_commands
     where user_id in (select c.user_id from public.user_lifecycle_commands c
                        where c.completed and c.completed_at < v_before
                          and not exists (select 1 from public.user_suspensions s where s.user_id = c.user_id)
                        limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    return v_total + v_count;
end;
$$;

-- The tables of Supabase's sign-in service. Apart from the others: if Supabase takes these rights away, only this step fails.
create function public.prune_auth_records(p_days integer, p_limit integer default 5000)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
    v_before timestamptz;
    v_total integer := 0;
    v_count integer;
begin
    if coalesce(p_days, 0) not between 90 and 3650 or coalesce(p_limit, 0) not between 1 and 20000 then
        raise exception using errcode = '22023', message = 'RETENTION_ARGUMENT_INVALID';
    end if;
    v_before := now() - make_interval(days => p_days);

    -- A line of the journal holds the id and the e-mail of the account. Lines about a person without an account go at once: the person is in
    -- traits when the server acted (actor zero), else the actor.
    delete from auth.audit_log_entries
     where id in (select x.id
                    from (select l.id, l.created_at,
                                 coalesce(l.payload #>> '{traits,user_id}',
                                          nullif(l.payload ->> 'actor_id', '00000000-0000-0000-0000-000000000000')) as person
                            from auth.audit_log_entries l) x
                   where x.created_at < v_before
                      or (x.person is not null and not exists (select 1 from auth.users u where u.id::text = x.person))
                   limit p_limit);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;

    -- Unfinished sign-ins through Google and the like; the service means to drop them after a day itself.
    delete from auth.flow_state
     where id in (select f.id from auth.flow_state f where f.created_at < now() - interval '1 day' limit p_limit);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;

    -- An open sign-in keeps the address and the browser. Nobody has used it for the whole period: it closes, the person signs in again.
    delete from auth.sessions
     where id in (select s.id from auth.sessions s
                   where greatest(s.created_at, s.updated_at, s.refreshed_at at time zone 'utc') < v_before
                   limit p_limit);
    get diagnostics v_count = row_count;
    return v_total + v_count;
end;
$$;

revoke all on function public.forget_client_traces(integer, integer, integer), public.prune_service_rows(integer, integer),
    public.forget_old_journals(integer, integer), public.prune_auth_records(integer, integer) from public, anon, authenticated;
grant execute on function public.forget_client_traces(integer, integer, integer), public.prune_service_rows(integer, integer),
    public.forget_old_journals(integer, integer), public.prune_auth_records(integer, integer) to service_role;

-- Two dead tables. Last: dropping a table with a key to auth.users locks auth.users until the commit, and sign-ins wait behind it.
drop table public.frontend_metrics;
drop table private.finance_review_fix_20261220;

commit;

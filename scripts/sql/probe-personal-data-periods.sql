-- Probe of 20261231890000_personal_data_periods: for the live database after the migration, and in CI on the full chain
-- (scripts/test-booking-events-db.mjs). It creates one synthetic business with its people and, for every rule of the daily job, a row past its
-- period and a row still inside it; runs the job; looks at both. The commands of the job work on the whole database, so inside this
-- transaction they take real rows of that age too: the rollback gives them back, nothing is sent and nothing stays. Short timeouts. Prints
-- «PROBE OK …» as the result row, or stops with the list of everything that differs.
--   docker exec -i <db> psql -X -U postgres -v ON_ERROR_STOP=1 -f - < scripts/sql/probe-personal-data-periods.sql
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '20s';
set local idle_in_transaction_session_timeout = '30s';

create temp table probe_seed on commit drop as select gen_random_uuid() as v;
-- The id of a synthetic row by its name.
create function pg_temp.i(p_name text) returns uuid language sql as $$ select md5(v::text || p_name)::uuid from probe_seed $$;
create function pg_temp.hash(p_name text) returns text language sql as $$ select encode(sha256(convert_to(v::text || p_name, 'UTF8')), 'hex') from probe_seed $$;
create function pg_temp.ago(p_days numeric) returns timestamptz language sql as $$ select now() - p_days * interval '1 day' $$;
-- What a question answers before the job and after it. «before» proves that the row was there to be taken.
create temp table probe_checks(n integer generated always as identity, what text, question text, before text, after text) on commit drop;
create function pg_temp.look(p_after boolean) returns void language plpgsql as $$
declare v_check record; v_got text; v_want text; v_wrong text := '';
begin
    for v_check in select * from probe_checks order by n loop
        execute v_check.question into v_got;
        v_want := case when p_after then v_check.after else v_check.before end;
        if v_got is distinct from v_want then
            v_wrong := v_wrong || format(E'\n  %s: «%s», not «%s»', v_check.what, v_got, v_want);
        end if;
    end loop;
    if v_wrong <> '' then raise exception 'PROBE % the job:%', case when p_after then 'after' else 'before' end, v_wrong; end if;
end $$;

do $probe$
declare
    v_user text; v_row record; v_text text; v_day date := (now() at time zone 'Asia/Bishkek')::date; v_logs bigint;
    c_marker constant text := 'Удалённый пользователь';
begin
    -- For the server only.
    foreach v_text in array array['public.forget_client_traces(integer,integer,integer)', 'public.prune_service_rows(integer,integer)',
        'public.forget_old_journals(integer,integer)', 'public.prune_auth_records(integer,integer)', 'public.anonymize_old_bookings_pii(integer)',
        'public.cleanup_old_finance_logs(integer)', 'public.finalize_due_account_deletions(integer)', 'private.forget_account(uuid)'] loop
        if has_function_privilege('anon', v_text, 'execute') or has_function_privilege('authenticated', v_text, 'execute')
           or has_function_privilege('service_role', v_text, 'execute') is distinct from (v_text !~ '^private') then
            raise exception 'PROBE: who may call %', v_text;
        end if;
    end loop;
    -- A period that would take living rows is refused.
    foreach v_text in array array['forget_client_traces(0, 90)', 'forget_client_traces(30, 30)', 'forget_client_traces(null, null)', 'prune_service_rows(0)', 'prune_service_rows(30, 0)',
        'forget_old_journals(7)', 'forget_old_journals(null)', 'prune_auth_records(30)', 'prune_auth_records(365, null)'] loop
        begin
            execute 'select public.' || v_text;
            raise exception 'PROBE: % was taken', v_text;
        exception when invalid_parameter_value then
            null;
        end;
    end loop;

    -- People. «leaver» asked to delete the account a week ago, «removed» is deleted by the platform, «stays» goes nowhere, «ahead» comes
    -- tomorrow.
    foreach v_user in array array['owner', 'master', 'platform', 'leaver', 'removed', 'stays', 'ahead', 'blocked'] loop
        insert into auth.users(id, aud, role, email) values (pg_temp.i(v_user), 'authenticated', 'authenticated', 'probe-' || pg_temp.i(v_user) || '@example.invalid');
        insert into public.profiles(id, full_name) values (pg_temp.i(v_user), 'Probe ' || v_user) on conflict (id) do update set full_name = excluded.full_name;
    end loop;
    update public.profiles set telegram_id = 990000000000 + (random() * 999999999)::bigint where id in (pg_temp.i('leaver'), pg_temp.i('removed'), pg_temp.i('stays'));
    insert into public.user_global_roles(user_id, role_id) select pg_temp.i('platform'), r.id from public.roles r where r.key = 'super_admin';
    insert into public.user_suspensions(user_id, reason, created_by) values (pg_temp.i('blocked'), 'Probe', pg_temp.i('platform'));
    insert into public.businesses(id, owner_id, name, slug, is_approved, tz)
        select pg_temp.i(b), pg_temp.i('owner'), 'Probe periods', 'probe-' || left(pg_temp.i(b)::text, 13), true, 'Asia/Bishkek' from unnest(array['biz', 'elsewhere']) b;
    delete from public.business_sections where biz_id = pg_temp.i('biz');
    insert into public.user_roles(user_id, role_id, biz_id) select pg_temp.i('owner'), r.id, pg_temp.i('biz') from public.roles r where r.key = 'owner' on conflict do nothing;
    insert into public.branches(id, biz_id, name, is_active) values (pg_temp.i('branch'), pg_temp.i('biz'), 'Probe', true);
    insert into public.staff(id, biz_id, branch_id, full_name, is_active, user_id) values (pg_temp.i('staff'), pg_temp.i('biz'), pg_temp.i('branch'), 'Probe Master', true, pg_temp.i('master'));
    insert into public.services(id, biz_id, branch_id, name_ru, duration_min, price_from, price_to, active) values (pg_temp.i('cut'), pg_temp.i('biz'), pg_temp.i('branch'), 'Стрижка', 30, 700, 700, true);
    insert into public.service_staff(service_id, staff_id, is_active) values (pg_temp.i('cut'), pg_temp.i('staff'), true) on conflict do nothing;
    insert into public.staff_branch_assignments(biz_id, staff_id, branch_id, valid_from) values (pg_temp.i('biz'), pg_temp.i('staff'), pg_temp.i('branch'), v_day - 3000);
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);

    -- Visits, each on its own hour of its own day, with a line in the shift of that day.
    for v_row in select * from (values
        ('past', 2560, 10, null, 'Гость прежних лет', '+996555000201', 'web'), ('fresh', 2550, 10, null, 'Гость', '+996555000202', 'web'),
        ('chat31', 32, 10, null, 'Гость с чатом', '+996555000203', 'web'), ('chat29', 28, 10, null, 'Гость с чатом', '+996555000204', 'web'), ('asked', 28, 11, null, 'Гость просит стереть', '+996555000205', 'web'),
        ('queue31', 32, 12, null, 'Из очереди', '+996555000206', 'walk_in'), ('queue29', 28, 12, null, 'Из очереди', '+996555000207', 'walk_in'),
        ('leaver', 20, 10, 'leaver', null, null, 'walk_in'), ('removed', 20, 11, 'removed', null, null, 'walk_in'), ('stays', 20, 12, 'stays', null, null, 'walk_in')) b(name, days, hour, client, guest, phone, source) loop
        insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_id, client_name, client_phone, client_note)
            values (pg_temp.i(v_row.name), pg_temp.i('biz'), pg_temp.i('branch'), pg_temp.i('cut'), pg_temp.i('staff'), (v_day - v_row.days + make_time(v_row.hour, 0, 0)) at time zone 'Asia/Bishkek',
                    (v_day - v_row.days + make_time(v_row.hour, 30, 0)) at time zone 'Asia/Bishkek', 'paid', v_row.source, case when v_row.client is not null then pg_temp.i(v_row.client) end, v_row.guest, v_row.phone, 'Пожелание');
        insert into public.reviews(booking_id, client_id, rating, guest_phone) values (pg_temp.i(v_row.name), case when v_row.client is not null then pg_temp.i(v_row.client) end, 5, v_row.phone);
        if v_row.source = 'walk_in' then
            insert into public.walk_in_queue_entries(id, biz_id, branch_id, staff_id, booking_id, queue_day, client_id, client_phone_e164, origin, created_by, status, joined_at, closed_at, request_id)
                values (pg_temp.i('entry ' || v_row.name), pg_temp.i('biz'), pg_temp.i('branch'), pg_temp.i('staff'), pg_temp.i(v_row.name), v_day - v_row.days, case when v_row.client is not null then pg_temp.i(v_row.client) end,
                        coalesce(v_row.phone, '+99655500021' || v_row.hour % 10), 'staff', pg_temp.i('owner'), 'done', pg_temp.ago(v_row.days), pg_temp.ago(v_row.days), gen_random_uuid());
        end if;
    end loop;
    insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_id, client_name, client_phone)
        values (pg_temp.i('ahead'), pg_temp.i('biz'), pg_temp.i('branch'), pg_temp.i('cut'), pg_temp.i('staff'), (v_day + 1 + time '10:00') at time zone 'Asia/Bishkek', (v_day + 1 + time '10:30') at time zone 'Asia/Bishkek',
                'confirmed', 'web', pg_temp.i('ahead'), 'Придёт завтра', '+996555000208');
    insert into public.booking_guest_telegram(booking_id, token_hash, token_expires_at, chat_id)
        select pg_temp.i(b), pg_temp.hash(b), now(), 990000000001 from unnest(array['chat31', 'chat29', 'asked', 'leaver', 'removed', 'stays']) b;
    insert into public.staff_shifts(id, staff_id, biz_id, branch_id, shift_date, opened_at, status)
        select pg_temp.i('shift ' || d), pg_temp.i('staff'), pg_temp.i('biz'), pg_temp.i('branch'), v_day - d, pg_temp.ago(d), 'open' from unnest(array[2560, 2550, 20]) d;
    insert into public.staff_shift_items(id, shift_id, booking_id, client_name, service_name, service_amount, payment_method)
        values (pg_temp.i('line past'), pg_temp.i('shift 2560'), pg_temp.i('past'), 'Имя из смены', 'Стрижка', 700, 'cash'), (pg_temp.i('line past, no visit'), pg_temp.i('shift 2560'), null, 'Имя без записи', 'Стрижка', 300, 'cash'),
               (pg_temp.i('line fresh'), pg_temp.i('shift 2550'), pg_temp.i('fresh'), 'Имя из смены', 'Стрижка', 700, 'cash'),
               (pg_temp.i('line leaver'), pg_temp.i('shift 20'), pg_temp.i('leaver'), 'Имя ушедшего', 'Стрижка', 700, 'cash'), (pg_temp.i('line removed'), pg_temp.i('shift 20'), pg_temp.i('removed'), 'Имя удалённого', 'Стрижка', 700, 'cash'),
               (pg_temp.i('line stays'), pg_temp.i('shift 20'), pg_temp.i('stays'), 'Имя оставшегося', 'Стрижка', 700, 'cash');
    update public.staff_shifts set status = 'closed', closed_at = opened_at + interval '8 hours' where biz_id = pg_temp.i('biz');
    insert into public.promotion_use_reverts(booking_id, biz_id, client_id, promotion_applied, reason, reverted_by) select pg_temp.i(b), pg_temp.i('biz'), pg_temp.i(b), '{}', 'Probe', pg_temp.i('owner') from unnest(array['leaver', 'removed', 'stays']) b;
    -- Messages about a visit: sent, prepared and waiting for another attempt, not prepared yet; links to a review and to a new visit; the
    -- weekly letters of this business and of one these people never came to.
    insert into public.booking_notification_outbox(id, booking_id, booking_revision, event_type, status, prepared_at, completed_at)
        select pg_temp.i(e || ' ' || c), pg_temp.i(c), 900, e, s, case when p then now() end, case when s = 'sent' then now() end
          from unnest(array['leaver', 'removed', 'stays']) c, (values ('confirm', 'sent', true), ('hold', 'pending', true), ('cancel', 'pending', false)) m(e, s, p);
    insert into public.booking_notification_deliveries(event_id, delivery_key, channel, payload)
        select pg_temp.i(e || ' ' || c), 'email:' || pg_temp.hash(e || c), 'email', '{"text": "Имя"}' from unnest(array['leaver', 'removed', 'stays']) c, unnest(array['confirm', 'hold']) e;
    insert into public.review_request_tokens(token_hash, booking_id, expires_at) select pg_temp.hash('review ' || c), pg_temp.i(c), now() + interval '7 days' from unnest(array['leaver', 'removed', 'stays']) c;
    insert into public.return_reminder_tokens(token_hash, booking_id, expires_at) select pg_temp.hash('return ' || c), pg_temp.i(c), now() + interval '7 days' from unnest(array['leaver', 'removed', 'stays']) c;
    insert into public.weekly_digests(biz_id, week_start, status, data)
        select pg_temp.i(b), date_trunc('week', v_day)::date, 'sent', '{"lapsed": {"total": 1, "clients": [{"name": "Имя"}]}}' from unnest(array['biz', 'elsewhere']) b;
    insert into public.visit_package_plans(id, biz_id, name_ru, visit_count, validity_days, discount_type, discount_value) values (pg_temp.i('plan'), pg_temp.i('biz'), 'Probe', 5, 30, 'percent', 10);
    insert into public.client_visit_packages(id, client_name, plan_id, remaining_visits, visits_total, valid_until, purchased_at)
        select pg_temp.i('package ' || d), 'Имя на пакете', pg_temp.i('plan'), 0, 5, v_day - d + 30, pg_temp.ago(d) from unnest(array[2560, 2550]) d;
    insert into public.staff_finance_operation_logs(id, staff_id, biz_id, operation_type, log_level, message, created_at)
        select pg_temp.i(l || d), pg_temp.i('staff'), pg_temp.i('biz'), 'error', l, 'Probe', pg_temp.ago(d) from unnest(array['error', 'info']) l, unnest(array[366, 364]) d;

    -- Fingerprints of who wrote and who booked.
    insert into public.client_assistant_usage(id, biz_id, client_id, phone_hash, guest_hash, status, channel, cost_micro_usd, created_at)
        select pg_temp.i('usage ' || k || d), pg_temp.i('biz'), case when k = 'account' then pg_temp.i('stays') end, case when k = 'phone' then pg_temp.hash('phone') end, case when k = 'guest' then pg_temp.hash('guest') end, 'answered', 'web', 7, pg_temp.ago(d)
          from unnest(array['account', 'phone', 'guest']) k, unnest(array[91, 89]) d;
    insert into public.booking_creation_requests(request_id, caller_hash, payload_hash, created_at) select pg_temp.i('receipt ' || d), pg_temp.hash('caller'), pg_temp.hash('payload'), pg_temp.ago(d) from unnest(array[91, 89]) d;

    insert into public.analytics_events(id, event_type, source, client_id) select pg_temp.i('event of ' || c), 'probe', 'web', case when c <> 'a guest' then pg_temp.i(c) end from unnest(array['nobody', 'leaver', 'removed', 'stays', 'a guest']) c;

    -- Messages to the team; a purchase still open keeps its rows.
    delete from public.shift_notification_outbox where biz_id = pg_temp.i('biz');
    insert into public.shift_notification_outbox(id, shift_id, biz_id, event, status, updated_at)
        select pg_temp.i('shift message ' || s), pg_temp.i(s), pg_temp.i('biz'), 'shift_closed', 'sent', pg_temp.ago(d) from (values ('shift 2560', 31), ('shift 20', 29)) m(s, d);
    insert into public.supply_rounds(id, biz_id, branch_id, status, finished_at) values (pg_temp.i('bought'), pg_temp.i('biz'), pg_temp.i('branch'), 'done', pg_temp.ago(31)), (pg_temp.i('buying'), pg_temp.i('biz'), pg_temp.i('branch'), 'shopping', null);
    insert into public.day_off_notification_outbox(id, biz_id, event, dedupe_key, status, updated_at)
        select pg_temp.i('day off ' || s || d), pg_temp.i('biz'), 'day_freed', pg_temp.hash('day off ' || s || d), s, pg_temp.ago(d) from (values ('sent', 31), ('failed', 31), ('sent', 29), ('pending', 31)) m(s, d);
    insert into public.supply_notification_outbox(id, biz_id, branch_id, round_id, event, dedupe_key, status, updated_at)
        select pg_temp.i('supply ' || k || d), pg_temp.i('biz'), pg_temp.i('branch'), case when k <> 'none' then pg_temp.i(k) end, 'overdue', pg_temp.hash('supply ' || k || d), 'sent', pg_temp.ago(d)
          from (values ('none', 31), ('bought', 31), ('buying', 31), ('bought', 29)) m(k, d);
    insert into public.whatsapp_code_sends(id, purpose, phone_tail, status, created_at) select pg_temp.i('code ' || d), 'login', '0201', 'accepted', pg_temp.ago(d) from unnest(array[31, 29]) d;
    insert into public.whatsapp_messages(id, whatsapp_message_id, from_phone, message_type, message_timestamp, created_at) select pg_temp.i('message ' || d), pg_temp.hash('message ' || d), '+996555000201', 'text', now(), pg_temp.ago(d) from unnest(array[31, 29]) d;
    insert into public.application_submission_blocks(id, application_kind, subject_phone, blocked_until, released_at)
        values (pg_temp.i('block over'), 'staff', '+996555000201', pg_temp.ago(31), null), (pg_temp.i('block lately over'), 'staff', '+996555000201', pg_temp.ago(29), null),
               (pg_temp.i('block released'), 'staff', '+996555000201', pg_temp.ago(-30), pg_temp.ago(31)), (pg_temp.i('block acts'), 'staff', '+996555000201', pg_temp.ago(-30), null);
    insert into public.desk_devices(id, biz_id, branch_id, name) values (pg_temp.i('tablet'), pg_temp.i('biz'), pg_temp.i('branch'), 'Probe');
    insert into public.desk_visits(id, device_id, user_id, locale, opened_at, ended_at, end_reason) select pg_temp.i('at the tablet ' || h), pg_temp.i('tablet'), pg_temp.i('stays'), 'ru', now() - h * interval '1 hour', now() - h * interval '1 hour', 'closed' from unnest(array[25, 23]) h;
    insert into public.desk_unlocks(id, device_id, biz_id, branch_id, user_id, requested_at, ended_at, end_reason) select pg_temp.i('unlock ' || d), pg_temp.i('tablet'), pg_temp.i('biz'), pg_temp.i('branch'), pg_temp.i('owner'), pg_temp.ago(d), pg_temp.ago(d), 'closed' from unnest(array[181, 179]) d;
    insert into public.telegram_web_login_attempts(token_hash, browser_hash, expires_at) select pg_temp.hash('telegram ' || h), pg_temp.hash('browser'), now() - h * interval '1 hour' from unnest(array[25, 23]) h;
    insert into public.yandex_oauth_states(state_hash, flow, expires_at) select pg_temp.hash('yandex ' || h), 'sign_in', now() - h * interval '1 hour' from unnest(array[25, 23]) h;
    insert into public.mobile_session_grants(code_hash, code_challenge, user_id, expires_at) select pg_temp.hash('grant ' || h), pg_temp.hash('challenge'), pg_temp.i('stays'), now() - h * interval '1 hour' from unnest(array[25, 23]) h;

    -- Journals.
    insert into public.business_clients(id, biz_id, client_id) select pg_temp.i('card ' || c), pg_temp.i('biz'), pg_temp.i(c) from unnest(array['leaver', 'removed', 'stays']) c;
    insert into public.business_client_notes(id, biz_id, business_client_id, body, author_user_id) select pg_temp.i('note about ' || c), pg_temp.i('biz'), pg_temp.i('card ' || c), 'Заметка о клиенте', pg_temp.i('owner') from unnest(array['leaver', 'removed', 'stays']) c;
    insert into public.business_client_audit(id, biz_id, business_client_id, action, before_body, after_body, at) select pg_temp.i('edit ' || d), pg_temp.i('biz'), pg_temp.i('card stays'), 'note_edited', 'Было', 'Стало', pg_temp.ago(d) from unnest(array[366, 364]) d;
    insert into public.business_client_audit(id, biz_id, business_client_id, action, other_kind, other_masked_phone, at) select pg_temp.i('merge ' || d), pg_temp.i('biz'), pg_temp.i('card stays'), 'card_merged', 'guest', '… 02 01', pg_temp.ago(d) from unnest(array[366, 364]) d;
    insert into public.business_client_notes(id, biz_id, business_client_id, body, author_user_id, created_at, updated_at, deleted_at)
        select pg_temp.i('note ' || k), pg_temp.i('biz'), pg_temp.i('card stays'), 'Заметка', pg_temp.i('owner'), pg_temp.ago(400), pg_temp.ago(400), case when d is not null then pg_temp.ago(d) end from (values ('deleted long ago', 366), ('deleted', 364), ('kept', null)) n(k, d);
    insert into public.business_admin_log(id, biz_id, action, created_at) select pg_temp.i(a || d), pg_temp.i('biz'), a, pg_temp.ago(d) from unnest(array['phone', 'client_added', 'client_known', 'accepted']) a, unnest(array[366, 364]) d;
    insert into public.telegram_auth_audit_log(id, event_type, telegram_id, user_id, created_at) values (pg_temp.i('telegram 366'), 'probe', 990000000002, null, pg_temp.ago(366)), (pg_temp.i('telegram 364'), 'probe', 990000000002, null, pg_temp.ago(364)),
        (pg_temp.i('telegram leaver'), 'probe', null, pg_temp.i('leaver'), now()), (pg_temp.i('telegram removed'), 'probe', null, pg_temp.i('removed'), now()), (pg_temp.i('telegram stays'), 'probe', null, pg_temp.i('stays'), now());
    insert into public.telegram_auth_audit_log(id, event_type, telegram_id) select pg_temp.i('by number ' || p.full_name), 'probe', p.telegram_id from public.profiles p where p.id in (pg_temp.i('leaver'), pg_temp.i('removed'), pg_temp.i('stays'));
    insert into public.business_registration_applications(id, applicant_user_id, contact_name, phone, email, business_name, comment, directory_links, review_note, status, reviewed_at)
        select pg_temp.i('application ' || a), case when a in ('leaver', 'removed', 'stays') then pg_temp.i(a) end, 'Контакт', '+99655500030' || row_number() over (), 'probe@example.invalid', 'Probe ' || pg_temp.i(a), 'Комментарий', '{"map": "https://example.invalid"}', 'Решение', s, case when d is not null then pg_temp.ago(d) end
          from (values ('366', 'rejected', 366), ('364', 'rejected', 364), ('undecided', 'new', null), ('leaver', 'rejected', 1), ('removed', 'rejected', 1), ('stays', 'rejected', 1)) x(a, s, d);
    update public.business_registration_applications set created_at = pg_temp.ago(400), updated_at = pg_temp.ago(case when id = pg_temp.i('application 364') then 370 else 366 end)
     where id in (pg_temp.i('application 366'), pg_temp.i('application 364'), pg_temp.i('application undecided'));
    insert into public.business_role_applications(id, applicant_user_id, biz_id, requested_role, status, applicant_name, applicant_email, applicant_phone, message, evidence_links, review_note, created_at, updated_at, reviewed_at)
        select pg_temp.i('role ' || d), pg_temp.i('stays'), pg_temp.i('biz'), 'staff', 'rejected', 'Имя', 'probe@example.invalid', '+996555000401', 'Письмо', '{"work": "https://example.invalid"}', 'Решение', pg_temp.ago(400), pg_temp.ago(400), pg_temp.ago(d) from unnest(array[366, 364]) d;
    insert into public.application_moderation_actions(id, application_kind, application_id, action, target_user_id, reason, created_at)
        select pg_temp.i('decision ' || a), 'staff', gen_random_uuid(), 'rejected', case when d = 1 then pg_temp.i(a) end, 'Причина', pg_temp.ago(d) from (values ('366', 366), ('364', 364), ('leaver', 1), ('removed', 1), ('stays', 1)) x(a, d);
    insert into public.user_lifecycle_commands(user_id, actor_id, action, reason, completed, created_at, completed_at)
        values (pg_temp.i('nobody 366'), pg_temp.i('platform'), 'delete', 'Причина', true, pg_temp.ago(366), pg_temp.ago(366)), (pg_temp.i('nobody 364'), pg_temp.i('platform'), 'delete', 'Причина', true, pg_temp.ago(364), pg_temp.ago(364)),
               (pg_temp.i('blocked'), pg_temp.i('platform'), 'block', 'Причина', true, pg_temp.ago(366), pg_temp.ago(366)), (pg_temp.i('leaver'), pg_temp.i('platform'), 'unblock', 'Причина', true, pg_temp.ago(9), pg_temp.ago(9));

    -- The sign-in service: a line of a sign-in, a line of the server about a person, a line about nobody.
    insert into auth.audit_log_entries(id, payload, created_at, ip_address)
        select pg_temp.i('sign-in ' || k), json_build_object('action', 'login', 'actor_id', pg_temp.i(p), 'actor_username', 'probe@example.invalid'), pg_temp.ago(d), '' from (values ('366', 'stays', 366), ('364', 'stays', 364), ('of nobody', 'nobody 364', 1), ('of the leaver', 'leaver', 1)) x(k, p, d)
        union all
        select pg_temp.i('server ' || k), json_build_object('action', 'user_modified', 'actor_id', '00000000-0000-0000-0000-000000000000', 'actor_username', 'service_role', 'traits', case when p is null then '{}'::jsonb else jsonb_build_object('user_id', pg_temp.i(p), 'user_email', 'probe@example.invalid') end), pg_temp.ago(1), ''
          from (values ('about a person', 'stays'), ('about nobody', 'nobody 364'), ('about no person', null)) x(k, p);
    insert into auth.flow_state(id, provider_type, authentication_method, provider_access_token, created_at) select pg_temp.i('flow ' || h), 'google', 'oauth', 'probe', now() - h * interval '1 hour' from unnest(array[25, 23]) h;
    insert into auth.sessions(id, user_id, created_at, updated_at, refreshed_at, ip) values (pg_temp.i('session 366'), pg_temp.i('stays'), pg_temp.ago(366), null, null, '192.0.2.1'), (pg_temp.i('session 364'), pg_temp.i('stays'), pg_temp.ago(364), null, null, '192.0.2.1'),
        (pg_temp.i('session in use'), pg_temp.i('stays'), pg_temp.ago(900), pg_temp.ago(900), pg_temp.ago(1) at time zone 'utc', '192.0.2.1');

    insert into public.account_deletion_requests(user_id, status, requested_at, scheduled_for) values (pg_temp.i('leaver'), 'pending', pg_temp.ago(8), pg_temp.ago(1));

    -- Questions. A list by age answers which of the pair is left.
    insert into probe_checks(what, question, before, after) values
        ('the name, the number and the wish of a visit', $q$select string_agg(concat_ws('/', client_name, client_phone, client_note), ', ' order by start_at) from public.bookings where id in (pg_temp.i('past'), pg_temp.i('fresh'))$q$, 'Гость прежних лет/+996555000201/Пожелание, Гость/+996555000202/Пожелание', 'Anonymized, Гость/+996555000202/Пожелание'),
        ('the visit of a guest who asked the salon to erase them', $q$select concat_ws('/', client_name, client_phone, client_note) from public.bookings where id = pg_temp.i('asked')$q$, 'Гость просит стереть/+996555000205/Пожелание', c_marker),
        ('the number in a review', $q$select string_agg(coalesce(r.guest_phone, '-') || '/' || r.rating, ', ' order by b.start_at) from public.reviews r join public.bookings b on b.id = r.booking_id where b.id in (pg_temp.i('past'), pg_temp.i('fresh'))$q$, '+996555000201/5, +996555000202/5', '-/5, +996555000202/5'),
        ('names in the lines of old shifts, their money', $q$select string_agg(concat_ws('/', i.client_name, i.service_amount), ', ' order by s.shift_date, i.service_amount) from public.staff_shift_items i join public.staff_shifts s on s.id = i.shift_id where s.id in (pg_temp.i('shift 2560'), pg_temp.i('shift 2550'))$q$, 'Имя без записи/300.00, Имя из смены/700.00, Имя из смены/700.00', c_marker || '/300.00, ' || c_marker || '/700.00, Имя из смены/700.00'),
        ('old shifts stay closed', $q$select string_agg(status, ',') from public.staff_shifts where biz_id = pg_temp.i('biz')$q$, 'closed,closed,closed', 'closed,closed,closed'),
        ('a period writes nothing into the money journal', $q$select count(*)::text from public.staff_finance_operation_logs where biz_id = pg_temp.i('biz') and shift_id = pg_temp.i('shift 2560') and operation_type = 'item_update'$q$, '0', '0'),
        ('the name on a package', $q$select string_agg(coalesce(client_name, '-'), ', ' order by purchased_at) from public.client_visit_packages where plan_id = pg_temp.i('plan')$q$, 'Имя на пакете, Имя на пакете', '-, Имя на пакете'),
        ('the money journal, errors too', $q$select string_agg(log_level || ' ' || (current_date - created_at::date), ', ' order by created_at, log_level) from public.staff_finance_operation_logs where id in (pg_temp.i('error366'), pg_temp.i('info366'), pg_temp.i('error364'), pg_temp.i('info364'))$q$, 'error 366, info 366, error 364, info 364', 'error 364, info 364'),
        ('chats of guests', $q$select string_agg(b.client_name, ', ' order by b.start_at) from public.booking_guest_telegram t join public.bookings b on b.id = t.booking_id where b.id in (pg_temp.i('chat31'), pg_temp.i('chat29'), pg_temp.i('asked'))$q$, 'Гость с чатом, Гость с чатом, Гость просит стереть', 'Гость с чатом'),
        ('the chat inside its period', $q$select count(*)::text from public.booking_guest_telegram where booking_id = pg_temp.i('chat29')$q$, '1', '1'),
        ('numbers in the queue', $q$select string_agg(coalesce(client_phone_e164, '-') || '/' || status, ', ' order by queue_day) from public.walk_in_queue_entries where id in (pg_temp.i('entry queue31'), pg_temp.i('entry queue29'))$q$, '+996555000206/done, +996555000207/done', '-/done, +996555000207/done'),
        ('who wrote to the chat, the cost stays', $q$select string_agg((num_nonnulls(client_id, phone_hash, guest_hash)) || '/' || cost_micro_usd, ', ' order by created_at) from public.client_assistant_usage where biz_id = pg_temp.i('biz')$q$, '1/7, 1/7, 1/7, 1/7, 1/7, 1/7', '0/7, 0/7, 0/7, 1/7, 1/7, 1/7'),
        ('who has not come for long, in the weekly letters', $q$select string_agg(jsonb_array_length(d.data #> '{lapsed,clients}') || ' of ' || (d.data #>> '{lapsed,total}'), ', ' order by d.biz_id = pg_temp.i('elsewhere')) from public.weekly_digests d where d.biz_id in (pg_temp.i('biz'), pg_temp.i('elsewhere'))$q$, '1 of 1, 1 of 1', '0 of 1, 1 of 1'),
        ('a visit ahead', $q$select concat_ws('/', (client_id is not null)::text, client_name, client_phone, status) from public.bookings where id = pg_temp.i('ahead')$q$, 'true/Придёт завтра/+996555000208/confirmed', 'true/Придёт завтра/+996555000208/confirmed'),
        ('the limit on a row of statistics covers old rows', $q$select convalidated::text from pg_constraint where conname = 'analytics_events_bounded'$q$, 'true', 'true'),
        ('receipts of bookings', $q$select string_agg((current_date - created_at::date)::text, ',' order by created_at) from public.booking_creation_requests where request_id in (pg_temp.i('receipt 91'), pg_temp.i('receipt 89'))$q$, '91,89', '89'),
        ('whose events are in the statistics', $q$select string_agg(k || case when e.client_id is null then ' -' else ' +' end, ', ' order by k) from unnest(array['nobody', 'leaver', 'removed', 'stays', 'a guest']) k join public.analytics_events e on e.id = pg_temp.i('event of ' || k)$q$, 'a guest -, leaver +, nobody +, removed +, stays +', 'a guest -, leaver -, nobody -, removed -, stays +'),
        ('messages about a closed shift', $q$select string_agg((current_date - updated_at::date)::text, ',' order by updated_at) from public.shift_notification_outbox where biz_id = pg_temp.i('biz')$q$, '31,29', '29'),
        ('messages about days off', $q$select string_agg(status || ' ' || (current_date - updated_at::date), ', ' order by status, updated_at) from public.day_off_notification_outbox where biz_id = pg_temp.i('biz')$q$, 'failed 31, pending 31, sent 31, sent 29', 'pending 31, sent 29'),
        ('messages about purchases', $q$select string_agg(coalesce(r.status, 'none') || ' ' || (current_date - o.updated_at::date), ', ' order by r.status nulls first, o.updated_at) from public.supply_notification_outbox o left join public.supply_rounds r on r.id = o.round_id where o.biz_id = pg_temp.i('biz')$q$, 'none 31, done 31, done 29, shopping 31', 'done 29, shopping 31'),
        ('marks of codes and messages of WhatsApp', $q$select (select string_agg((current_date - created_at::date)::text, ',' order by created_at) from public.whatsapp_code_sends where id in (pg_temp.i('code 31'), pg_temp.i('code 29'))) || '/' || (select string_agg((current_date - created_at::date)::text, ',' order by created_at) from public.whatsapp_messages where id in (pg_temp.i('message 31'), pg_temp.i('message 29')))$q$, '31,29/31,29', '29/29'),
        ('blocks on applications', $q$select string_agg(k, ', ' order by k) from unnest(array['block over', 'block lately over', 'block released', 'block acts']) k where exists (select 1 from public.application_submission_blocks b where b.id = pg_temp.i(k))$q$, 'block acts, block lately over, block over, block released', 'block acts, block lately over'),
        ('at the tablet', $q$select (select count(*) from public.desk_visits where device_id = pg_temp.i('tablet')) || '/' || (select string_agg((current_date - requested_at::date)::text, ',' order by requested_at) from public.desk_unlocks where device_id = pg_temp.i('tablet'))$q$, '2/181,179', '1/179'),
        ('expired attempts to sign in', $q$select concat_ws('/', (select count(*) from public.telegram_web_login_attempts where token_hash in (pg_temp.hash('telegram 25'), pg_temp.hash('telegram 23'))), (select count(*) from public.yandex_oauth_states where state_hash in (pg_temp.hash('yandex 25'), pg_temp.hash('yandex 23'))), (select count(*) from public.mobile_session_grants where user_id = pg_temp.i('stays')))$q$, '2/2/2', '1/1/1'),
        ('texts in the journal of notes', $q$select string_agg(concat_ws('/', action, before_body, after_body, other_masked_phone), ', ' order by at, action) from public.business_client_audit where business_client_id = pg_temp.i('card stays')$q$, 'card_merged/… 02 01, note_edited/Было/Стало, card_merged/… 02 01, note_edited/Было/Стало', 'card_merged, note_edited, card_merged/… 02 01, note_edited/Было/Стало'),
        ('deleted notes', $q$select string_agg(k, ', ' order by k) from unnest(array['note deleted long ago', 'note deleted', 'note kept']) k where exists (select 1 from public.business_client_notes n where n.id = pg_temp.i(k))$q$, 'note deleted, note deleted long ago, note kept', 'note deleted, note kept'),
        ('what an administrator did', $q$select string_agg(action || ' ' || (current_date - created_at::date), ', ' order by action, created_at) from public.business_admin_log where biz_id = pg_temp.i('biz')$q$, 'accepted 366, accepted 364, client_added 366, client_added 364, client_known 366, client_known 364, phone 366, phone 364', 'accepted 366, accepted 364, client_added 364, client_known 364, phone 364'),
        ('the journal of Telegram', $q$select string_agg((current_date - created_at::date)::text, ',' order by created_at) from public.telegram_auth_audit_log where telegram_id = 990000000002$q$, '366,364', '364'),
        ('contacts in applications', $q$select string_agg(k || ' ' || concat_ws('/', nullif(a.contact_name, ''), nullif(a.phone, ''), a.email, a.comment, nullif(a.directory_links::text, '{}'), a.review_note, a.status), ', ' order by k) from unnest(array['366', 'undecided']) k join public.business_registration_applications a on a.id = pg_temp.i('application ' || k)$q$,
            '366 Контакт/+996555000301/probe@example.invalid/Комментарий/{"map": "https://example.invalid"}/Решение/rejected, undecided Контакт/+996555000303/probe@example.invalid/Комментарий/{"map": "https://example.invalid"}/Решение/new', '366 rejected, undecided new'),
        ('contacts decided on within the year', $q$select concat_ws('/', contact_name, phone) from public.business_registration_applications where id = pg_temp.i('application 364')$q$, 'Контакт/+996555000302', 'Контакт/+996555000302'),
        ('contacts in applications for a role', $q$select string_agg(concat_ws('/', applicant_name, applicant_email, applicant_phone, message, nullif(evidence_links::text, '{}'), review_note, status), ', ' order by reviewed_at) from public.business_role_applications where biz_id = pg_temp.i('biz')$q$,
            'Имя/probe@example.invalid/+996555000401/Письмо/{"work": "https://example.invalid"}/Решение/rejected, Имя/probe@example.invalid/+996555000401/Письмо/{"work": "https://example.invalid"}/Решение/rejected', 'rejected, Имя/probe@example.invalid/+996555000401/Письмо/{"work": "https://example.invalid"}/Решение/rejected'),
        ('decisions of the platform', $q$select string_agg(k, ',' order by k) from unnest(array['366', '364']) k where exists (select 1 from public.application_moderation_actions m where m.id = pg_temp.i('decision ' || k))$q$, '364,366', '364'),
        ('commands of the platform', $q$select string_agg(k, ',' order by k) from unnest(array['nobody 366', 'nobody 364', 'blocked']) k where exists (select 1 from public.user_lifecycle_commands c where c.user_id = pg_temp.i(k))$q$, 'blocked,nobody 364,nobody 366', 'blocked,nobody 364'),
        ('the journal of the sign-in service', $q$select string_agg(k, ', ' order by k) from unnest(array['sign-in 366', 'sign-in 364', 'sign-in of nobody', 'sign-in of the leaver', 'server about a person', 'server about nobody', 'server about no person']) k where exists (select 1 from auth.audit_log_entries l where l.id = pg_temp.i(k))$q$,
            'server about a person, server about no person, server about nobody, sign-in 364, sign-in 366, sign-in of nobody, sign-in of the leaver', 'server about a person, server about no person, sign-in 364'),
        ('unfinished sign-ins', $q$select count(*)::text from auth.flow_state where id in (pg_temp.i('flow 25'), pg_temp.i('flow 23'))$q$, '2', '1'),
        ('open sign-ins', $q$select string_agg(k, ', ' order by k) from unnest(array['session 366', 'session 364', 'session in use']) k where exists (select 1 from auth.sessions s where s.id = pg_temp.i(k))$q$, 'session 364, session 366, session in use', 'session 364, session in use');
    -- An account goes the same way whoever deletes it: the person or the platform. Somebody else's data next to it stays.
    foreach v_user in array array['leaver', 'removed', 'stays'] loop
        insert into probe_checks(what, question, before, after)
        select format(q.what, v_user), replace(q.question, '@@', v_user), q.before, case when v_user = 'stays' then q.before else q.after end from (values
            ('the account of %s', $q$select count(*)::text from auth.users where id = pg_temp.i('@@')$q$, '1', '0'),
            ('visits of %s', $q$select (client_id is not null) || '/' || coalesce(client_name, '-') || '/' || coalesce(client_note, '-') from public.bookings where id = pg_temp.i('@@')$q$, 'true/-/Пожелание', 'false/' || c_marker || '/-'),
            ('what the salon noted about %s', $q$select count(*)::text from public.business_client_notes where id = pg_temp.i('note about @@')$q$, '1', '0'),
            ('reviews of %s', $q$select count(*)::text from public.reviews where booking_id = pg_temp.i('@@')$q$, '1', '0'),
            ('the name of %s in a shift', $q$select (client_name ~ '^Имя') || '/' || service_amount from public.staff_shift_items where id = pg_temp.i('line @@')$q$, 'true/700.00', 'false/700.00'),
            ('what the money journal says about %s', $q$select coalesce(max(message), '-') from public.staff_finance_operation_logs where metadata ->> 'item_id' = pg_temp.i('line @@')::text and operation_type = 'item_update'$q$, '-', 'Обновлена позиция смены: данные клиента удалены по его запросу'),
            ('the chat of %s', $q$select count(*)::text from public.booking_guest_telegram where booking_id = pg_temp.i('@@')$q$, '1', '0'),
            ('messages about the visit of %s', $q$select string_agg(o.event_type || ' ' || o.status || ' ' || (select count(*) from public.booking_notification_deliveries d where d.event_id = o.id), ', ' order by o.event_type) from public.booking_notification_outbox o where o.booking_id = pg_temp.i('@@') and o.booking_revision = 900$q$, 'cancel pending 0, confirm sent 1, hold pending 1', 'cancel pending 0, confirm sent 0, hold obsolete 0'),
            ('links to the visit of %s', $q$select (select count(*) from public.review_request_tokens where booking_id = pg_temp.i('@@')) || '/' || (select count(*) from public.return_reminder_tokens where booking_id = pg_temp.i('@@'))$q$, '1/1', '0/0'),
            ('the number of %s in the queue', $q$select (client_phone_e164 is not null) || '/' || status from public.walk_in_queue_entries where id = pg_temp.i('entry @@')$q$, 'true/done', 'false/done'),
            ('sign-ins of %s through Telegram', $q$select count(*)::text from public.telegram_auth_audit_log where id in (pg_temp.i('telegram @@'), pg_temp.i('by number Probe @@'))$q$, '2', '0'),
            ('the application of %s', $q$select concat_ws('/', nullif(contact_name, ''), nullif(left(phone, 4), ''), email, comment, nullif(directory_links::text, '{}'), review_note, status) from public.business_registration_applications where id = pg_temp.i('application @@')$q$, 'Контакт/+996/probe@example.invalid/Комментарий/{"map": "https://example.invalid"}/Решение/rejected', 'rejected'),
            ('the promotion %s got back', $q$select (client_id is not null)::text from public.promotion_use_reverts where booking_id = pg_temp.i('@@')$q$, 'true', 'false'),
            ('why %s was refused', $q$select action || '/' || coalesce(reason, '-') from public.application_moderation_actions where id = pg_temp.i('decision @@')$q$, 'rejected/Причина', 'rejected/-')) q(what, question, before, after);
    end loop;
    insert into probe_checks(what, question, before, after) values
        ('the earlier unblocking of the leaver', $q$select count(*)::text from public.user_lifecycle_commands where user_id = pg_temp.i('leaver')$q$, '1', '0'),
        ('the request of the leaver', $q$select status from public.account_deletion_requests where user_id = pg_temp.i('leaver')$q$, 'pending', 'completed'),
        ('the receipt of the platform', $q$select coalesce(max(action || '/' || completed), '-') from public.user_lifecycle_commands where user_id = pg_temp.i('removed')$q$, '-', 'delete/true');
    perform pg_temp.look(false);

    -- A visit ahead stops a deletion by the platform, in the command and in the deletion itself: it may have appeared in between. A block goes on.
    begin
        perform public.prepare_user_lifecycle(pg_temp.i('platform'), pg_temp.i('ahead'), 'delete');
        raise exception 'PROBE: the command to delete a person with a visit ahead was taken';
    exception when raise_exception then
        if sqlerrm <> 'USER_LIFECYCLE_UPCOMING' then raise; end if;
    end;
    perform public.prepare_user_lifecycle(pg_temp.i('platform'), pg_temp.i('ahead'), 'block');
    update public.user_lifecycle_commands set action = 'delete' where user_id = pg_temp.i('ahead');
    begin
        delete from auth.users where id = pg_temp.i('ahead');
        raise exception 'PROBE: a person with a visit ahead was deleted';
    exception when raise_exception then
        if sqlerrm <> 'USER_LIFECYCLE_UPCOMING' then raise; end if;
    end;

    -- The platform deletes an account, a salon erases a guest, then the daily job in its own order.
    perform public.prepare_user_lifecycle(pg_temp.i('platform'), pg_temp.i('removed'), 'delete');
    delete from auth.users where id = pg_temp.i('removed');
    perform public.business_client_delete_guest_data(pg_temp.i('biz'), 'p:+996555000205', '0205');
    set local role service_role;
    v_logs := public.cleanup_old_finance_logs(365) + public.anonymize_old_bookings_pii(2555) + public.finalize_due_account_deletions(200)
        + public.forget_client_traces(30, 90) + public.prune_service_rows(30) + public.forget_old_journals(365) + public.prune_auth_records(365);
    reset role;
    perform pg_temp.look(true);

    -- The next day there is nothing left to take.
    if public.anonymize_old_bookings_pii(2555) + public.forget_client_traces(30, 90) + public.prune_service_rows(30) + public.forget_old_journals(365) + public.prune_auth_records(365) <> 0
       and v_logs < 5000 then
        raise exception 'PROBE: the second run takes something again';
    end if;

    raise notice 'PROBE OK: every period is kept and erases what is past it';
    -- A lock of this session (no table, no row): it outlives the rollback and tells the last line that every check passed.
    perform pg_advisory_lock(20261231, pg_backend_pid());
end;
$probe$;

rollback;
-- A result row, for a client that shows no notices (the management API). Releases the lock.
select case when pg_advisory_unlock(20261231, pg_backend_pid())
    then 'PROBE OK: personal data periods; rolled back' else 'PROBE FAILED: see the error above' end as probe;

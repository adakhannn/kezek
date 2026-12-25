-- Probe of 20261231300000_business_administrators and 20261231780000_administrator_adds_a_client: for the live database after the migration, and in CI on the full chain
-- (scripts/test-booking-events-db.mjs). Safe to run any time: short timeouts, only rows it creates itself (two synthetic businesses, their people
-- and visits), always rolled back at the end; it locks no existing row and sends nothing (the queued messages go with the rollback). It holds the
-- lifecycle lock (184207) for its fraction of a second: a role given meanwhile waits for it.
-- Prints «PROBE OK …» as a notice and as the result row, or stops at the first failed check.
--   docker exec -i <db> psql -X -U postgres -v ON_ERROR_STOP=1 -f - < scripts/sql/probe-administrators.sql
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '20s';
set local idle_in_transaction_session_timeout = '30s';

-- What a command answered: 'ok …' or the message of its refusal. For this session only.
create function pg_temp.said(p_sql text) returns text language plpgsql as $$
declare v_answer text;
begin
    execute p_sql into v_answer;
    return 'ok ' || coalesce(v_answer, 'null');
exception when others then return sqlerrm;
end;
$$;

do $probe$
declare
    v_owner uuid := gen_random_uuid(); v_coowner uuid := gen_random_uuid(); v_here uuid := gen_random_uuid(); v_there uuid := gen_random_uuid();
    v_foreign uuid := gen_random_uuid(); v_gone uuid := gen_random_uuid(); v_master uuid := gen_random_uuid(); v_client uuid := gen_random_uuid(); v_other_owner uuid := gen_random_uuid();
    v_user uuid; v_biz uuid := gen_random_uuid(); v_other_biz uuid := gen_random_uuid(); v_branch uuid := gen_random_uuid(); v_branch2 uuid := gen_random_uuid();
    v_branch3 uuid := gen_random_uuid(); v_other_branch uuid := gen_random_uuid(); v_staff uuid := gen_random_uuid(); v_gone_card uuid := gen_random_uuid(); v_cut uuid := gen_random_uuid();
    v_both uuid := gen_random_uuid(); v_own uuid := gen_random_uuid(); v_cancel uuid := gen_random_uuid(); v_take uuid := gen_random_uuid(); v_take2 uuid := gen_random_uuid();
    v_own_past uuid := gen_random_uuid(); v_payload jsonb; v_other_rows integer;
    v_past uuid := gen_random_uuid(); v_past2 uuid := gen_random_uuid(); v_future uuid := gen_random_uuid(); v_case record; v_text text; v_json jsonb; v_count integer; v_invitation uuid;
    v_open jsonb := '[{"start":"00:00","end":"23:59"}]'; v_start timestamptz;
    v_hash text[] := array(select encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex') from generate_series(1, 12));
begin
    -- Grants: the tables are for nobody, the commands for the server, the two commands without consent are gone.
    foreach v_text in array array['business_admins', 'business_admin_invitations', 'business_admin_log'] loop
        if (select not c.relrowsecurity from pg_class c where c.oid = ('public.' || v_text)::regclass)
           or exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r where has_any_column_privilege(r, 'public.' || v_text, 'select,insert,update')
                or has_table_privilege(r, 'public.' || v_text, 'delete,truncate')) then
            raise exception 'PROBE: % is open', v_text;
        end if;
    end loop;
    foreach v_text in array array['business_administrators(uuid,uuid)', 'create_administrator_invitation(uuid,uuid,text,boolean,uuid[],uuid)', 'cancel_administrator_invitation(uuid,uuid,uuid)',
        'set_business_administrator(uuid,uuid,uuid,boolean,uuid[])', 'remove_business_administrator(uuid,uuid,uuid)', 'administrator_invitation(text,uuid)',
        'accept_administrator_invitation(text,uuid)', 'administrator_client_phone(uuid,uuid)', 'administrator_add_client(uuid,uuid,text,text)', 'mark_booking_attendance_command(uuid,uuid,uuid,boolean)'] loop
        if has_function_privilege('anon', 'public.' || v_text, 'execute') or has_function_privilege('authenticated', 'public.' || v_text, 'execute')
           or not has_function_privilege('service_role', 'public.' || v_text, 'execute') then
            raise exception 'PROBE: grants of % differ', v_text;
        end if;
    end loop;
    if to_regprocedure('public.grant_branch_admin(uuid,uuid)') is not null or to_regprocedure('public.revoke_branch_admin(uuid,uuid)') is not null then
        raise exception 'PROBE: rights can still be given without consent';
    end if;

    foreach v_user in array array[v_owner, v_coowner, v_here, v_there, v_foreign, v_gone, v_master, v_client, v_other_owner, v_both] loop
        insert into auth.users(id, aud, role, email) values (v_user, 'authenticated', 'authenticated', 'probe-' || v_user || '@example.invalid');
    end loop;
    insert into public.businesses(id, owner_id, name, slug, is_approved, tz, branch_limit) values
        (v_biz, v_owner, 'Probe desk', 'probe-' || left(v_biz::text, 13), false, 'Asia/Bishkek', 5),
        (v_other_biz, v_other_owner, 'Probe other', 'probe-' || left(v_other_biz::text, 13), false, 'Asia/Bishkek', 5);
    insert into public.business_subscriptions(biz_id, plan_code, status, trial_ends_at)
        select v_biz, p.code, 'trialing', now() + interval '1 day' from public.billing_plans p where p.code = 'salon'
        on conflict (biz_id) do update set plan_code = excluded.plan_code, status = excluded.status, trial_ends_at = excluded.trial_ends_at;
    insert into public.branches(id, biz_id, name, is_active) values (v_branch, v_biz, 'Probe 1', true), (v_branch2, v_biz, 'Probe 2', true), (v_other_branch, v_other_biz, 'Probe other', true);
    -- A second owner by the role owner (the business-wide role admin was retired in 20261231510000).
    insert into public.user_roles(user_id, biz_id, role_id) select v_coowner, v_biz, r.id from public.roles r where r.key = 'owner';
    insert into public.staff(id, biz_id, branch_id, full_name, user_id, is_active) values
        (v_staff, v_biz, v_branch, 'Probe Master', v_master, true), (v_gone_card, v_biz, v_branch, 'Probe Gone', v_gone, true);
    insert into public.services(id, biz_id, branch_id, name_ru, duration_min, price_from, price_to, active) values (v_cut, v_biz, v_branch, 'Стрижка', 15, 100, 100, true);
    insert into public.service_staff(service_id, staff_id, is_active) values (v_cut, v_staff, true) on conflict do nothing;
    insert into public.branch_working_hours(biz_id, branch_id, day_of_week, intervals, breaks) select v_biz, v_branch, d, v_open, '[]' from generate_series(0, 6) d;
    insert into public.staff_branch_assignments(biz_id, staff_id, branch_id, valid_from) values (v_biz, v_staff, v_branch, (now() at time zone 'Asia/Bishkek')::date - 60);
    insert into public.staff_schedule_versions(staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by)
        select v_staff, v_biz, v_branch, 'week', (now() at time zone 'Asia/Bishkek')::date - 60, jsonb_object_agg(d::text, jsonb_build_object('intervals', v_open, 'breaks', '[]'::jsonb)), 1, private.day_off_system_actor() from generate_series(1, 7) d;

    -- Only the owner invites, reads the list, limits and removes.
    for v_case in select * from (values ('master', v_master), ('client', v_client), ('another owner', v_other_owner), ('nobody', null::uuid)) c(who, actor) loop
        foreach v_text in array array[format('select public.business_administrators(%L, %L)::text', v_biz, v_case.actor),
            format('select public.create_administrator_invitation(%L, %L, %L, true, null, null)::text', v_biz, v_case.actor, v_hash[12]),
            format('select public.cancel_administrator_invitation(%L, %L, %L)::text', v_biz, v_case.actor, gen_random_uuid()),
            format('select public.set_business_administrator(%L, %L, %L, true, null)::text', v_biz, v_case.actor, v_here),
            format('select public.remove_business_administrator(%L, %L, %L)::text', v_biz, v_case.actor, v_here)] loop
            if pg_temp.said(v_text) <> 'ADMINISTRATOR_FORBIDDEN' then raise exception 'PROBE: % was answered %', v_case.who, pg_temp.said(v_text); end if;
        end loop;
    end loop;

    -- The links: this branch, the second one, all branches (then cancelled), expired, for the person of the team, and of the other business.
    perform public.create_administrator_invitation(v_biz, v_owner, v_hash[1], false, array[v_branch], null);
    perform public.create_administrator_invitation(v_biz, v_owner, v_hash[2], false, array[v_branch2], null);
    v_invitation := (public.create_administrator_invitation(v_biz, v_owner, v_hash[3], true, null, null) ->> 'id')::uuid;
    perform public.create_administrator_invitation(v_biz, v_owner, v_hash[4], true, null, null);
    update public.business_admin_invitations set expires_at = now() - interval '1 second' where token_hash = v_hash[4];
    perform public.create_administrator_invitation(v_biz, v_owner, v_hash[5], true, null, v_gone);
    perform public.create_administrator_invitation(v_biz, v_owner, v_hash[6], true, null, v_gone);
    perform public.create_administrator_invitation(v_other_biz, v_other_owner, v_hash[7], true, null, null);
    if pg_temp.said(format('select public.create_administrator_invitation(%L, %L, %L, false, array[%L]::uuid[], null)::text', v_biz, v_owner, v_hash[8], v_other_branch)) <> 'ADMINISTRATOR_BRANCHES_INVALID'
       or pg_temp.said(format('select public.create_administrator_invitation(%L, %L, %L, true, null, %L)::text', v_biz, v_owner, v_hash[8], v_client)) <> 'ADMINISTRATOR_TARGET_INVALID'
       or pg_temp.said(format('select public.create_administrator_invitation(%L, %L, %L, true, null, %L)::text', v_biz, v_owner, v_hash[8], v_coowner)) <> 'ADMINISTRATOR_ALREADY_MANAGES'
       or public.cancel_administrator_invitation(v_other_biz, v_other_owner, v_invitation)
       or not public.cancel_administrator_invitation(v_biz, v_owner, v_invitation) or public.cancel_administrator_invitation(v_biz, v_owner, v_invitation) then
        raise exception 'PROBE: an invitation that should be refused was not';
    end if;
    if exists (select 1 from public.branch_admins ba join public.branches b on b.id = ba.branch_id where b.biz_id in (v_biz, v_other_biz)) then
        raise exception 'PROBE: an invitation gave a right before it was accepted';
    end if;

    for v_case in select * from (values
        ('a wrong token', v_hash[11], v_here, 'ADMINISTRATOR_LINK_INVALID'), ('a cancelled link', v_hash[3], v_here, 'ADMINISTRATOR_LINK_CANCELLED'),
        ('an expired link', v_hash[4], v_here, 'ADMINISTRATOR_LINK_EXPIRED'), ('a replaced link', v_hash[5], v_gone, 'ADMINISTRATOR_LINK_CANCELLED'),
        ('a link of another person', v_hash[6], v_here, 'ADMINISTRATOR_LINK_FOREIGN'), ('the owner', v_hash[1], v_owner, 'ADMINISTRATOR_ALREADY_MANAGES'),
        ('a co-owner', v_hash[1], v_coowner, 'ADMINISTRATOR_ALREADY_MANAGES'), ('nobody', v_hash[1], null, 'ADMINISTRATOR_FORBIDDEN'),
        ('the first press', v_hash[1], v_here, 'ok {"already": false, "business_name": "Probe desk"}'), ('the second press', v_hash[1], v_here, 'ok {"already": true, "business_name": "Probe desk"}'),
        ('a used link', v_hash[1], v_client, 'ADMINISTRATOR_LINK_USED'), ('a second link of the business', v_hash[2], v_here, 'ADMINISTRATOR_ALREADY'),
        ('the second branch', v_hash[2], v_there, 'ok {"already": false, "business_name": "Probe desk"}'), ('the team', v_hash[6], v_gone, 'ok {"already": false, "business_name": "Probe desk"}'),
        ('the other business', v_hash[7], v_foreign, 'ok {"already": false, "business_name": "Probe other"}')) c(what, hash, actor, answer) loop
        v_text := pg_temp.said(format('select public.accept_administrator_invitation(%L, %L)::text', v_case.hash, v_case.actor));
        if v_text <> v_case.answer then raise exception 'PROBE: % was answered %', v_case.what, v_text; end if;
    end loop;
    if (select count(*) from public.branch_admins where user_id = v_here) <> 1 or (select count(*) from public.branch_admins where user_id = v_gone) <> 2
       or exists (select 1 from public.user_roles where user_id in (v_here, v_there, v_foreign)) or public.finance_can_manage_business(v_here, v_biz) then
        raise exception 'PROBE: accepting gave other rights than the link says';
    end if;

    -- A new branch joins who has all of them, and only them.
    insert into public.branches(id, biz_id, name, is_active) values (v_branch3, v_biz, 'Probe 3', true);
    if (select array_agg(user_id) from public.branch_admins where branch_id = v_branch3) is distinct from array[v_gone] then raise exception 'PROBE: a new branch has other administrators'; end if;

    -- The owner sees who accepted, with a contact; nobody else's business.
    v_json := public.business_administrators(v_biz, v_owner);
    if jsonb_array_length(v_json -> 'administrators') is distinct from 3 or not v_json -> 'administrators' @> jsonb_build_array(jsonb_build_object('user_id', v_here, 'contact', 'probe-' || v_here || '@example.invalid',
            'all_branches', false, 'branch_ids', jsonb_build_array(v_branch), 'is_master', false)) or jsonb_array_length(v_json -> 'invitations') is distinct from 0
       or v_json::text ~ '[0-9a-f]{64}' or v_json -> 'team' is distinct from jsonb_build_array(jsonb_build_object('user_id', v_master, 'name', 'Probe Master', 'dismissed', false)) then
        raise exception 'PROBE: the owner sees %', v_json;
    end if;

    -- Dismissed: the card closes, and the administrator of all branches is gone with it.
    update public.staff set is_active = false where id = v_gone_card;
    if exists (select 1 from public.branch_admins where user_id = v_gone) or exists (select 1 from public.business_admins where user_id = v_gone)
       or pg_temp.said(format('select public.accept_administrator_invitation(%L, %L)::text', v_hash[6], v_gone)) <> 'ADMINISTRATOR_LINK_USED' then
        raise exception 'PROBE: a dismissed person keeps or takes back the branches';
    end if;
    -- A link for «a new person» is not for them; one made for them by name is, and the owner finds them in the list.
    v_invitation := (public.create_administrator_invitation(v_biz, v_owner, v_hash[9], true, null, null) ->> 'id')::uuid;
    if pg_temp.said(format('select public.administrator_invitation(%L, %L)::text', v_hash[9], v_gone)) <> 'ADMINISTRATOR_LINK_DISMISSED'
       or pg_temp.said(format('select public.accept_administrator_invitation(%L, %L)::text', v_hash[9], v_gone)) <> 'ADMINISTRATOR_LINK_DISMISSED'
       or pg_temp.said(format('select public.administrator_invitation(%L, %L)::text', v_hash[9], v_client)) not like 'ok {"accepted": false%'
       or not public.business_administrators(v_biz, v_owner) -> 'team' @> jsonb_build_array(jsonb_build_object('user_id', v_gone, 'dismissed', true)) then
        raise exception 'PROBE: a dismissed person comes back by a link for anybody';
    end if;
    perform public.cancel_administrator_invitation(v_biz, v_owner, v_invitation);
    v_invitation := (public.create_administrator_invitation(v_biz, v_owner, v_hash[10], true, null, v_gone) ->> 'id')::uuid;
    if pg_temp.said(format('select public.administrator_invitation(%L, %L)::text', v_hash[10], v_gone)) not like 'ok {"accepted": false%' then raise exception 'PROBE: the owner cannot ask a dismissed person back'; end if;
    perform public.cancel_administrator_invitation(v_biz, v_owner, v_invitation);

    -- role × command. The visit is in the first branch.
    v_start := date_trunc('hour', now()) - interval '26 hours';
    insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, start_at, end_at, status, client_id, client_name, client_phone) values
        (v_past, v_biz, v_branch, v_cut, v_staff, v_start, v_start + interval '15 minutes', 'confirmed', v_client, 'Probe Client', '+996555000141'),
        (v_past2, v_biz, v_branch, v_cut, v_staff, v_start + interval '1 hour', v_start + interval '75 minutes', 'confirmed', null, 'Probe Guest', '+996555000142'),
        (v_future, v_biz, v_branch, v_cut, v_staff, v_start + interval '98 hours', v_start + interval '98 hours 15 minutes', 'confirmed', v_client, 'Probe Client', '+996555000141');
    for v_case in select * from (values ('administrator of another branch', v_there), ('administrator of another business', v_foreign), ('dismissed', v_gone), ('client', v_client), ('nobody', null::uuid)) c(who, actor) loop
        foreach v_text in array array[format('select public.mark_booking_attendance_command(%L, %L, %L, true)::text', v_past, v_biz, v_case.actor),
            format('select public.mark_booking_attendance_command(%L, %L, %L, false)::text', v_past, v_biz, v_case.actor),
            format('select public.administrator_client_phone(%L, %L)', v_past, v_case.actor), format('select public.booking_history(%L, %L)::text', v_past, v_case.actor),
            format('select public.administrator_add_client(%L, %L, ''Probe'', ''+996555000150'')', v_branch, v_case.actor),
            format('select public.cancel_booking_by_business(%L, %L, %L, ''mistake'', null)::text', v_future, v_biz, v_case.actor),
            format('select public.booking_move_options(%L, %L, current_date + 2)::text', v_future, v_case.actor),
            format('select public.walk_in_staff_queue(%L, %L, null, %L, ''reception'')::text', v_biz, v_branch, v_case.actor)] loop
            if pg_temp.said(v_text) not in ('BOOKING_FORBIDDEN', 'BOOKING_NOT_FOUND', 'WALK_IN_FORBIDDEN', 'INVALID_WALK_IN_REQUEST', 'ADMINISTRATOR_FORBIDDEN') then raise exception 'PROBE: % runs % : %', v_case.who, v_text, pg_temp.said(v_text); end if;
        end loop;
    end loop;
    -- The owner, a co-owner and a master do not open numbers or add clients here: they have their own screens.
    foreach v_user in array array[v_owner, v_coowner, v_master] loop
        if pg_temp.said(format('select public.administrator_client_phone(%L, %L)', v_past, v_user)) <> 'BOOKING_NOT_FOUND'
           or pg_temp.said(format('select public.administrator_add_client(%L, %L, ''Probe'', ''+996555000150'')', v_branch, v_user)) <> 'ADMINISTRATOR_FORBIDDEN' then
            raise exception 'PROBE: the commands of an administrator are open to others';
        end if;
    end loop;

    -- The administrator of this branch works, and hears nothing about sums. The site calls with the service role's claims.
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    v_json := public.mark_booking_attendance_command(v_past, v_biz, v_here, true);
    if v_json ->> 'status' is distinct from 'paid' or v_json -> 'promotion_info' is distinct from 'null'::jsonb then raise exception 'PROBE: «Пришёл» of an administrator answered %', v_json; end if;
    if (select e.actor_role from public.booking_events e where e.booking_id = v_past and e.kind = 'attended') is distinct from 'branch_admin' then raise exception 'PROBE: the history does not say the administrator marked it'; end if;
    update public.bookings set promotion_applied = '{"promotion_title":"Probe","discount_amount":10,"final_amount":90}'::jsonb where id = v_past;
    if public.mark_booking_attendance_command(v_past, v_biz, v_owner, true) -> 'promotion_info' ->> 'final_amount' is distinct from '90'
       or public.mark_booking_attendance_command(v_past, v_biz, v_here, true) -> 'promotion_info' is distinct from 'null'::jsonb then raise exception 'PROBE: an administrator is told a sum'; end if;
    if public.mark_booking_attendance_command(v_past2, v_biz, v_here, false) ->> 'status' is distinct from 'no_show' then raise exception 'PROBE: «Не пришёл» of an administrator'; end if;
    if public.administrator_client_phone(v_past, v_here) <> '+996555000141' or public.administrator_client_phone(v_past, v_here) <> '+996555000141' then raise exception 'PROBE: an administrator does not open a number'; end if;
    -- A statement of its own: it must see the rows the calls above wrote.
    if (select count(*) from public.business_admin_log where actor_id = v_here and action = 'phone' and booking_id = v_past) <> 1 then raise exception 'PROBE: a number is opened or counted otherwise'; end if;
    if public.booking_history(v_future, v_here) -> 'actions' ->> 'can_cancel' is distinct from 'true' then raise exception 'PROBE: an administrator does not cancel'; end if;
    -- A real cancellation by somebody who is an administrator and nothing else.
    insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, start_at, end_at, status, client_id, client_name, client_phone)
        select x.id, v_biz, v_branch, v_cut, v_staff, v_start + x.h * interval '1 hour', v_start + x.h * interval '1 hour' + interval '15 minutes', 'confirmed', null, 'Probe Guest', '+996555000144'
          from (values (v_cancel, 99), (v_take, 100), (v_take2, 102)) x(id, h);
    v_json := public.cancel_booking_by_business(v_cancel, v_biz, v_here, 'client_asked', null);
    if v_json ->> 'already_cancelled' is distinct from 'false' or (select status::text from public.bookings where id = v_cancel) <> 'cancelled'
       or (select e.actor_role || ' ' || e.reason_code from public.booking_events e where e.booking_id = v_cancel and e.kind = 'cancelled' and e.actor_id = v_here) is distinct from 'branch_admin client_asked' then
        raise exception 'PROBE: an administrator did not cancel';
    end if;
    -- 50 different bookings in a day, then no more; the one already opened stays open.
    insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, start_at, end_at, status, client_name, client_phone)
        select gen_random_uuid(), v_biz, v_branch, v_cut, v_staff, v_start - n * interval '1 day', v_start - n * interval '1 day' + interval '15 minutes', 'cancelled', 'Probe limit', '+996555000143' from generate_series(1, 50) n;
    select count(*) filter (where pg_temp.said(format('select public.administrator_client_phone(%L, %L)', b.id, v_here)) = 'ADMINISTRATOR_PHONE_LIMIT') into v_count from public.bookings b where b.biz_id = v_biz and b.client_name = 'Probe limit';
    if v_count <> 1 or public.administrator_client_phone(v_past, v_here) is null then raise exception 'PROBE: the daily limit of numbers let % through', 50 - v_count; end if;

    -- A client added by name and phone: the business of the branch gets the card, the answer names nobody.
    update public.staff set phone = '0555 000 152' where id = v_staff;
    for v_case in select * from (values ('a new number', '  Айпери   Т. ', '0555 000 151', 'ok added'), ('the same number', 'Другое имя', '+996 555 000 151', 'ok existing'), ('a guest of a visit', 'Probe', '+996555000142', 'ok existing'),
        ('the number of a master', 'Probe', '+996555000152', 'ok team'), ('no name', '  ', '+996555000153', 'ADMINISTRATOR_CLIENT_INVALID'), ('an unfinished number', 'Probe', '0555 00', 'ADMINISTRATOR_CLIENT_INVALID'),
        ('no number', 'Probe', null, 'ADMINISTRATOR_CLIENT_INVALID')) c(what, name, phone, answer) loop
        v_text := pg_temp.said(format('select public.administrator_add_client(%L, %L, %L, %L)', v_branch, v_here, v_case.name, v_case.phone));
        if v_text is distinct from v_case.answer then raise exception 'PROBE: % was answered %', v_case.what, v_text; end if;
    end loop;
    if (select array_agg(c.phone_e164 || ' ' || c.imported_name || ' ' || (c.created_by = v_here)) from public.business_clients c where c.biz_id = v_biz and c.imported_at is not null)
           is distinct from array['+996555000151 Айпери Т. true']
       or exists (select 1 from public.business_clients c where c.biz_id = v_other_biz) then
        raise exception 'PROBE: the added client is kept otherwise';
    end if;
    -- Every answer is written down without a number; the owner is told how many were added, and the list of changes stays about administrators.
    if (select array_agg(l.action || ' ' || (l.booking_id is null and l.target_user_id is null and l.biz_id = v_biz) order by l.action) from public.business_admin_log l where l.actor_id = v_here and l.action like 'client%')
           is distinct from array['client_added true', 'client_known true', 'client_known true', 'client_known true'] then
        raise exception 'PROBE: an added client is written down otherwise';
    end if;
    v_json := public.business_administrators(v_biz, v_owner);
    if not v_json -> 'administrators' @> jsonb_build_array(jsonb_build_object('user_id', v_here, 'clients_30d', 1)) or not v_json -> 'administrators' @> jsonb_build_array(jsonb_build_object('user_id', v_there, 'clients_30d', 0))
       or v_json -> 'log' @> '[{"action":"client_added"}]' or v_json -> 'log' @> '[{"action":"client_known"}]' or v_json -> 'log' @> '[{"action":"phone"}]' or jsonb_array_length(v_json -> 'log') = 0 then
        raise exception 'PROBE: the owner sees the added clients as %', v_json;
    end if;
    -- 200 attempts a day of one person, known numbers too; yesterday's do not count, and a colleague has their own.
    insert into public.business_admin_log(biz_id, action, actor_id, created_at)
        select v_biz, 'client_known', v_here, case when n > 195 then now() - interval '25 hours' else now() end from generate_series(1, 300) n;
    if pg_temp.said(format('select public.administrator_add_client(%L, %L, ''Probe'', ''+996555000154'')', v_branch, v_here)) <> 'ok added'
       or pg_temp.said(format('select public.administrator_add_client(%L, %L, ''Probe'', ''+996555000155'')', v_branch, v_here)) <> 'ADMINISTRATOR_CLIENT_LIMIT'
       or pg_temp.said(format('select public.administrator_add_client(%L, %L, ''Probe'', ''+996555000151'')', v_branch, v_here)) <> 'ADMINISTRATOR_CLIENT_LIMIT'
       or pg_temp.said(format('select public.administrator_add_client(%L, %L, ''Probe'', ''+996555000156'')', v_branch2, v_there)) <> 'ok added'
       or exists (select 1 from public.business_clients c where c.biz_id = v_biz and c.phone_e164 = '+996555000155') then
        raise exception 'PROBE: the daily limit of added clients differs';
    end if;

    -- An administrator who is also a master: card, hours and branch like the other master's.
    insert into public.staff(id, biz_id, branch_id, full_name, user_id, is_active) values (v_own, v_biz, v_branch, 'Probe Both', v_both, true);
    insert into public.service_staff(service_id, staff_id, is_active) values (v_cut, v_own, true) on conflict do nothing;
    insert into public.staff_branch_assignments(biz_id, staff_id, branch_id, valid_from) values (v_biz, v_own, v_branch, (now() at time zone 'Asia/Bishkek')::date - 60);
    insert into public.staff_schedule_versions(staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by)
        select v_own, v_biz, v_branch, 'week', (now() at time zone 'Asia/Bishkek')::date - 60, jsonb_object_agg(d::text, jsonb_build_object('intervals', v_open, 'breaks', '[]'::jsonb)), 1, private.day_off_system_actor() from generate_series(1, 7) d;
    insert into public.branch_admins(branch_id, user_id) values (v_branch, v_both);
    insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, start_at, end_at, status, client_name, client_phone)
        values (v_own_past, v_biz, v_branch, v_cut, v_own, v_start, v_start + interval '15 minutes', 'confirmed', 'Probe Guest', '+996555000145');
    -- Their own visit follows the master's rules: finished in the shift while «Финансы» are on, and never «Не пришёл».
    if pg_temp.said(format('select public.mark_booking_attendance_command(%L, %L, %L, true)::text', v_own_past, v_biz, v_both)) <> 'ATTENDANCE_NEEDS_SHIFT'
       or pg_temp.said(format('select public.mark_booking_attendance_command(%L, %L, %L, false)::text', v_own_past, v_biz, v_both)) <> 'BOOKING_FORBIDDEN'
       or public.mark_booking_attendance_command(v_own_past, v_biz, v_here, false) ->> 'status' is distinct from 'no_show' then
        raise exception 'PROBE: an administrator finishes their own visit past the shift';
    end if;
    -- Onto their own card, moved or made, a booking opens its number: written down and counted. Onto another card it does not.
    v_payload := jsonb_build_object('biz_id', v_biz, 'branch_id', v_branch, 'service_id', v_cut, 'mode', 'simple', 'duration_min', 15, 'client_name', 'Probe Guest', 'client_phone', '+996555000146');
    perform public.move_booking_by_business(gen_random_uuid(), v_take, v_biz, v_both, v_own, v_start + interval '100 hours', 'master_unavailable', null, null, true, true);
    if (select staff_id from public.bookings where id = v_take) <> v_own
       or (select array_agg(booking_id) from public.business_admin_log where actor_id = v_both and action = 'phone') is distinct from array[v_take] then
        raise exception 'PROBE: a booking taken to the own card is not in the log';
    end if;
    perform public.create_internal_booking_request(gen_random_uuid(), v_payload || jsonb_build_object('staff_id', v_own, 'start_at', v_start + interval '101 hours'), v_both);
    perform public.create_internal_booking_request(gen_random_uuid(), v_payload || jsonb_build_object('staff_id', v_staff, 'start_at', v_start + interval '101 hours'), v_both);
    perform public.move_booking_by_business(gen_random_uuid(), v_take, v_biz, v_both, v_own, v_start + interval '105 hours', 'master_unavailable', null, null, true, true);
    if (select count(*) from public.business_admin_log where actor_id = v_both and action = 'phone') <> 2 then raise exception 'PROBE: bookings of the own card are counted otherwise'; end if;
    -- The same 50 a day as opening a number; over it nothing is moved or made.
    insert into public.business_admin_log(biz_id, action, actor_id, booking_id)
        select v_biz, 'phone', v_both, b.id from (select id from public.bookings where biz_id = v_biz and client_name = 'Probe limit' order by id limit 48) b;
    if pg_temp.said(format('select public.move_booking_by_business(%L, %L, %L, %L, %L, %L, %L, null, null, true, true)::text', gen_random_uuid(), v_take2, v_biz, v_both, v_own, v_start + interval '102 hours', 'master_unavailable')) <> 'ADMINISTRATOR_PHONE_LIMIT'
       or pg_temp.said(format('select public.create_internal_booking_request(%L, %L, %L)::text', gen_random_uuid(), v_payload || jsonb_build_object('staff_id', v_own, 'start_at', v_start + interval '103 hours'), v_both)) <> 'ADMINISTRATOR_PHONE_LIMIT'
       or (select staff_id from public.bookings where id = v_take2) <> v_staff
       or exists (select 1 from public.bookings where staff_id = v_own and start_at = v_start + interval '103 hours') then
        raise exception 'PROBE: the own card goes around the daily limit of numbers';
    end if;

    -- Whose account a booking may name: an administrator nobody's, a master who was booked here, the management anybody's (found by the phone).
    for v_case in select * from (values ('an administrator, a stranger', v_here, v_staff, v_other_owner, 'BOOKING_CLIENT_NOT_ALLOWED'), ('an administrator, a client of the salon', v_here, v_staff, v_client, 'BOOKING_CLIENT_NOT_ALLOWED'),
        ('an administrator on the own card', v_both, v_own, v_client, 'BOOKING_CLIENT_NOT_ALLOWED'), ('a master, a stranger', v_master, v_staff, v_other_owner, 'BOOKING_CLIENT_NOT_ALLOWED'),
        ('a master, a client of the salon', v_master, v_staff, v_client, 'ok'), ('a co-owner, an account found by its phone', v_coowner, v_own, v_other_owner, 'ok')) c(what, actor, staff, client, answer) loop
        v_text := pg_temp.said(format('select public.create_internal_booking_request(%L, %L, %L)::text', gen_random_uuid(),
            v_payload || jsonb_build_object('staff_id', v_case.staff, 'client_id', v_case.client, 'start_at', v_start + interval '104 hours'), v_case.actor));
        if split_part(v_text, ' ', 1) <> v_case.answer then raise exception 'PROBE: % was answered %', v_case.what, v_text; end if;
    end loop;

    -- Over REST an administrator reads their own rows of branch_admins and no booking: the commands are the only way.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_here, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', v_here::text, true);
    execute 'set local role authenticated';
    select count(*) filter (where user_id = v_here), count(*) filter (where user_id <> v_here) into v_count, v_other_rows from public.branch_admins;
    select v_other_rows + count(*) into v_other_rows from public.bookings where biz_id = v_biz;
    execute 'reset role';
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true), set_config('request.jwt.claim.sub', '', true);
    if v_count <> 1 or v_other_rows <> 0 then raise exception 'PROBE: an administrator reads % own rows and % others over REST', v_count, v_other_rows; end if;

    -- A deactivated branch is closed to its administrator in every command, and open again with it.
    update public.branches set is_active = false where id = v_branch;
    foreach v_text in array array[format('select public.mark_booking_attendance_command(%L, %L, %L, false)::text', v_past2, v_biz, v_here), format('select public.administrator_client_phone(%L, %L)', v_past, v_here),
        format('select public.booking_history(%L, %L)::text', v_future, v_here), format('select public.cancel_booking_by_business(%L, %L, %L, ''mistake'', null)::text', v_future, v_biz, v_here),
        format('select public.administrator_add_client(%L, %L, ''Probe'', ''+996555000157'')', v_branch, v_here),
        format('select public.booking_move_options(%L, %L, current_date + 2)::text', v_future, v_here), format('select public.walk_in_staff_queue(%L, %L, null, %L, ''reception'')::text', v_biz, v_branch, v_here),
        format('select public.create_internal_booking_request(%L, %L, %L)::text', gen_random_uuid(), v_payload || jsonb_build_object('staff_id', v_staff, 'start_at', v_start + interval '106 hours'), v_here)] loop
        if pg_temp.said(v_text) not in ('BOOKING_FORBIDDEN', 'BOOKING_NOT_FOUND', 'WALK_IN_FORBIDDEN', 'ADMINISTRATOR_FORBIDDEN') then raise exception 'PROBE: a closed branch answers % : %', v_text, pg_temp.said(v_text); end if;
    end loop;
    update public.branches set is_active = true where id = v_branch;
    if pg_temp.said(format('select public.booking_history(%L, %L)::text', v_future, v_here)) not like 'ok %' then raise exception 'PROBE: an opened branch stays closed'; end if;

    -- Limited to the second branch, then removed: the next command already refuses, and the used link returns nothing.
    perform public.set_business_administrator(v_biz, v_owner, v_here, false, array[v_branch2]);
    if pg_temp.said(format('select public.booking_history(%L, %L)::text', v_future, v_here)) <> 'BOOKING_FORBIDDEN' then raise exception 'PROBE: a taken branch still works'; end if;
    perform public.set_business_administrator(v_biz, v_owner, v_here, true, null);
    if (select count(*) from public.branch_admins where user_id = v_here) <> 3 then raise exception 'PROBE: all branches are not all'; end if;
    if not public.remove_business_administrator(v_biz, v_owner, v_here) or public.remove_business_administrator(v_biz, v_owner, v_here) then raise exception 'PROBE: a removal is not answered once'; end if;
    if exists (select 1 from public.branch_admins where user_id = v_here)
       or pg_temp.said(format('select public.booking_history(%L, %L)::text', v_future, v_here)) <> 'BOOKING_FORBIDDEN'
       or pg_temp.said(format('select public.administrator_add_client(%L, %L, ''Probe'', ''+996555000158'')', v_branch, v_here)) <> 'ADMINISTRATOR_FORBIDDEN'
       or pg_temp.said(format('select public.accept_administrator_invitation(%L, %L)::text', v_hash[1], v_here)) <> 'ADMINISTRATOR_LINK_USED'
       or pg_temp.said(format('select public.set_business_administrator(%L, %L, %L, true, null)::text', v_biz, v_owner, v_here)) <> 'ADMINISTRATOR_NOT_FOUND' then
        raise exception 'PROBE: a removed administrator keeps or takes back something';
    end if;
    -- An administrator leaves by themselves, and only for themselves.
    if pg_temp.said(format('select public.remove_business_administrator(%L, %L, %L)::text', v_biz, v_there, v_owner)) <> 'ADMINISTRATOR_FORBIDDEN' or not public.remove_business_administrator(v_biz, v_there, v_there) then
        raise exception 'PROBE: leaving differs';
    end if;

    raise notice 'PROBE OK: only the owner invites, nothing before the acceptance, one branch means one branch, a removal works at once, no sums, one number at a time, a client is added blindly';
    -- A lock of this session (no table, no row): it outlives the rollback and tells the last line that every check passed.
    perform pg_advisory_lock(20261231, pg_backend_pid());
end;
$probe$;

rollback;
-- A result row, for a client that shows no notices (the management API). Releases the lock.
select case when pg_advisory_unlock(20261231, pg_backend_pid())
    then 'PROBE OK: administrators; rolled back' else 'PROBE FAILED: see the error above' end as probe;

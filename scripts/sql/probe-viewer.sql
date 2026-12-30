-- Probe of 20261231910000_viewer_in_one_question: for the live database after the migration, and in CI on the full chain
-- (scripts/test-booking-events-db.mjs). It creates one synthetic place with its people and visits. For every person it asks the six questions
-- of the former header from the tables, under the policies, and compares them with viewer_account(); then it looks at what viewer_home() says of
-- the visits, the live queue and the favorites. Safe to run any time: short timeouts, only rows it creates itself, always rolled back, sends
-- nothing. Prints «PROBE OK …» as the result row, or stops at the first difference.
--   docker exec -i <db> psql -X -U postgres -v ON_ERROR_STOP=1 -f - < scripts/sql/probe-viewer.sql
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '20s';
set local idle_in_transaction_session_timeout = '30s';

create temp table probe_seed on commit drop as select gen_random_uuid() as v;
-- The id of a synthetic row by its name.
create function pg_temp.i(p_name text) returns uuid language sql as $$ select md5(v::text || p_name)::uuid from probe_seed $$;

do $probe$
declare
    v_name text; v_person record; v_row record; v_id uuid; v_new jsonb; v_former jsonb; v_home jsonb; v_text text;
    v_day date := (now() at time zone 'Asia/Bishkek')::date;
begin
    foreach v_name in array array['public.viewer_account()', 'public.viewer_home()'] loop
        if has_function_privilege('anon', v_name, 'execute') or not has_function_privilege('authenticated', v_name, 'execute') then
            raise exception 'PROBE: who may call %', v_name;
        end if;
    end loop;

    foreach v_name in array array['owner', 'coowner', 'master', 'dismissed', 'administrator', 'platform', 'client', 'other', 'blocked', 'nameless', 'card', 'role'] loop
        insert into auth.users(id, aud, role, email) values (pg_temp.i(v_name), 'authenticated', 'authenticated', 'probe-' || pg_temp.i(v_name) || '@example.invalid');
        insert into public.profiles(id, full_name) values (pg_temp.i(v_name), 'Probe ' || v_name) on conflict (id) do update set full_name = excluded.full_name;
    end loop;
    delete from public.profiles where id = pg_temp.i('nameless');
    update public.profiles set audience = 'women', telegram_id = 990000000000 + (random() * 999999999)::bigint, telegram_verified = true where id = pg_temp.i('client');
    update public.profiles set audience = 'all', telegram_id = 991000000000 + (random() * 999999999)::bigint, telegram_verified = false where id = pg_temp.i('other');
    insert into public.user_global_roles(user_id, role_id) select pg_temp.i('platform'), r.id from public.roles r where r.key = 'super_admin';
    insert into public.user_suspensions(user_id, reason, created_by) values (pg_temp.i('blocked'), 'Probe', pg_temp.i('platform'));
    -- Not approved yet: its people work in it all the same, and a client who is booked there is told where.
    insert into public.businesses(id, owner_id, name, slug, is_approved, tz, branch_limit) values
        (pg_temp.i('biz'), pg_temp.i('owner'), 'Probe viewer', 'probe-' || left(pg_temp.i('biz')::text, 13), false, 'Asia/Almaty', 2);
    insert into public.business_subscriptions(biz_id, plan_code, status, trial_ends_at)
        select pg_temp.i('biz'), p.code, 'trialing', now() + interval '1 day' from public.billing_plans p where p.code = 'salon'
        on conflict (biz_id) do update set plan_code = excluded.plan_code, status = excluded.status, trial_ends_at = excluded.trial_ends_at;
    insert into public.user_roles(user_id, biz_id, role_id) select pg_temp.i('coowner'), pg_temp.i('biz'), r.id from public.roles r where r.key = 'owner';
    insert into public.branches(id, biz_id, name, address, coords, is_active) values
        (pg_temp.i('branch'), pg_temp.i('biz'), 'Probe', 'Probe street, 1', 'SRID=4326;POINT(72.8 40.51)', true), (pg_temp.i('second'), pg_temp.i('biz'), 'Probe 2', null, null, true);
    insert into public.staff(id, biz_id, branch_id, full_name, user_id, is_active) values
        (pg_temp.i('staff'), pg_temp.i('biz'), pg_temp.i('branch'), 'Probe Master', pg_temp.i('master'), true),
        (pg_temp.i('gone'), pg_temp.i('biz'), pg_temp.i('branch'), 'Probe Gone', pg_temp.i('dismissed'), true);
    update public.staff set is_active = false where id = pg_temp.i('gone');
    -- A card gives its person the role of a master, and the site asks for the two apart: here is one without the other.
    insert into public.staff(id, biz_id, branch_id, full_name, user_id, is_active) values (pg_temp.i('single'), pg_temp.i('biz'), pg_temp.i('branch'), 'Probe Card', pg_temp.i('card'), true);
    delete from public.user_roles where user_id = pg_temp.i('card');
    insert into public.user_roles(user_id, biz_id, role_id) select pg_temp.i('role'), pg_temp.i('biz'), r.id from public.roles r where r.key = 'staff';
    insert into public.branch_admins(branch_id, user_id) values (pg_temp.i('branch'), pg_temp.i('administrator')), (pg_temp.i('second'), pg_temp.i('administrator'));

    -- What the header knows: the answer, the same six questions as they were asked, and what is right.
    for v_person in select * from (values ('owner', 'owner'), ('coowner', 'owner'), ('master', 'staff_card staff_role'), ('dismissed', ''), ('administrator', 'administrator'),
                                          ('platform', 'super_admin'), ('client', 'telegram'), ('other', ''), ('nameless', ''), ('card', 'staff_card'), ('role', 'staff_role')) p(who, roles) loop
        v_id := pg_temp.i(v_person.who);
        perform set_config('request.jwt.claims', jsonb_build_object('sub', v_id, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', v_id::text, true), set_config('role', 'authenticated', true);
        v_new := public.viewer_account();
        select jsonb_build_object(
            'user_id', v_id,
            'super_admin', public.is_super_admin(),
            'owner', (select count(*) from public.businesses b where b.owner_id = v_id) > 0
                  or exists (select 1 from public.user_roles u join public.roles r on r.id = u.role_id where u.user_id = v_id and r.key = 'owner'),
            'staff_card', (select count(*) from public.staff s where s.user_id = v_id and s.is_active) > 0,
            'staff_role', exists (select 1 from public.user_roles u join public.roles r on r.id = u.role_id where u.user_id = v_id and r.key = 'staff'),
            'administrator', (select count(*) from public.branch_admins a where a.user_id = v_id) > 0,
            'full_name', (select p.full_name from public.profiles p where p.id = v_id),
            'telegram', exists (select 1 from public.profiles p where p.id = v_id and p.telegram_id is not null and p.telegram_verified),
            'audience', (select p.audience from public.profiles p where p.id = v_id)) into v_former;
        v_home := public.viewer_home();
        perform set_config('role', 'postgres', true);
        if v_new is distinct from v_former then raise exception 'PROBE: % is told %, the tables say %', v_person.who, v_new, v_former; end if;
        select coalesce(string_agg(key, ' ' order by key), '') into v_text from jsonb_each(v_new) where value = 'true'::jsonb;
        if v_text is distinct from v_person.roles then raise exception 'PROBE: % is «%», not «%»', v_person.who, v_text, v_person.roles; end if;
        if v_home is distinct from jsonb_build_object('user_id', v_id, 'favorites', '[]'::jsonb, 'queue', '[]'::jsonb, 'visit', null) then
            raise exception 'PROBE: the home page of % begins with %', v_person.who, v_home;
        end if;
    end loop;

    -- Visits. The nearest one of the client is the hold in two days: an earlier one is cancelled, over, a place in a live queue or of somebody else.
    insert into public.services(id, biz_id, branch_id, name_ru, duration_min, price_from, price_to, active) values (pg_temp.i('cut'), pg_temp.i('biz'), pg_temp.i('branch'), 'Стрижка', 30, 700, 700, true);
    insert into public.service_staff(service_id, staff_id, is_active) values (pg_temp.i('cut'), pg_temp.i('staff'), true) on conflict do nothing;
    insert into public.staff_branch_assignments(biz_id, staff_id, branch_id, valid_from) values (pg_temp.i('biz'), pg_temp.i('staff'), pg_temp.i('branch'), v_day - 30);
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true), set_config('request.jwt.claim.sub', '', true);
    for v_row in select * from (values ('over', 'client', -1, 10, 'confirmed', 'web'), ('queue', 'client', 1, 9, 'confirmed', 'walk_in'), ('cancelled', 'client', 1, 10, 'cancelled', 'web'), ('foreign', 'other', 1, 11, 'confirmed', 'web'),
                                       ('nearest', 'client', 2, 10, 'hold', 'web'), ('later', 'client', 3, 10, 'confirmed', 'web'), ('blocked', 'blocked', 4, 10, 'confirmed', 'web')) b(name, client, days, hour, status, source) loop
        insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_id, client_name, expires_at)
            values (pg_temp.i('visit ' || v_row.name), pg_temp.i('biz'), pg_temp.i('branch'), pg_temp.i('cut'), pg_temp.i('staff'), (v_day + v_row.days + make_time(v_row.hour, 0, 0)) at time zone 'Asia/Bishkek',
                    (v_day + v_row.days + make_time(v_row.hour, 30, 0)) at time zone 'Asia/Bishkek', v_row.status::public.booking_status, v_row.source, pg_temp.i(v_row.client), 'Probe', case when v_row.status = 'hold' then now() + interval '3 days' end);
    end loop;
    insert into public.walk_in_queue_entries(id, biz_id, branch_id, staff_id, booking_id, queue_day, client_id, origin, created_by, status, request_id)
        values (pg_temp.i('entry'), pg_temp.i('biz'), pg_temp.i('branch'), pg_temp.i('staff'), pg_temp.i('visit queue'), v_day + 1, pg_temp.i('client'), 'staff', pg_temp.i('owner'), 'waiting', gen_random_uuid());
    insert into public.client_favorites(client_id, branch_id, biz_id) values (pg_temp.i('client'), pg_temp.i('second'), pg_temp.i('biz')), (pg_temp.i('other'), pg_temp.i('branch'), pg_temp.i('biz')), (pg_temp.i('blocked'), pg_temp.i('branch'), pg_temp.i('biz'));

    for v_person in select * from (values ('client', 'nearest', 'second', 1), ('other', 'foreign', 'branch', 0)) p(who, visit, saved, places) loop
        v_id := pg_temp.i(v_person.who);
        perform set_config('request.jwt.claims', jsonb_build_object('sub', v_id, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', v_id::text, true), set_config('role', 'authenticated', true);
        v_home := public.viewer_home();
        perform set_config('role', 'postgres', true);
        select jsonb_build_object('id', b.id, 'status', b.status, 'start_at', b.start_at, 'place', 'Probe viewer', 'tz', 'Asia/Almaty', 'master', 'Probe Master',
                                  'address', 'Probe street, 1', 'lat', 40.51, 'lon', 72.8, 'day_closed', false) into v_new from public.bookings b where b.id = pg_temp.i('visit ' || v_person.visit);
        if v_home -> 'visit' is distinct from v_new then raise exception 'PROBE: the nearest visit of % is %, not %', v_person.who, v_home -> 'visit', v_new; end if;
        if v_home -> 'favorites' is distinct from jsonb_build_array(pg_temp.i(v_person.saved)) then raise exception 'PROBE: the favorites of % are %', v_person.who, v_home -> 'favorites'; end if;
        if v_home -> 'queue' is distinct from public.walk_in_client_entries(v_id) or jsonb_array_length(v_home -> 'queue') is distinct from v_person.places then
            raise exception 'PROBE: the queue of % is %', v_person.who, v_home -> 'queue';
        end if;
    end loop;

    -- «Закрыть и решить позже»: the branch is closed from yesterday on. Neither a hold nor a visit that has begun waits for the decision; the
    -- confirmed visit after the hold does.
    insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_id, client_name) values (pg_temp.i('visit running'), pg_temp.i('biz'),
        pg_temp.i('branch'), pg_temp.i('cut'), pg_temp.i('staff'), now() - interval '10 minutes', now() + interval '20 minutes', 'confirmed', 'web', pg_temp.i('other'), 'Probe');
    insert into public.branch_closures(biz_id, branch_id, date_from, date_to) values (pg_temp.i('biz'), pg_temp.i('branch'), v_day - 1, v_day + 5);
    v_id := pg_temp.i('other');
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_id, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', v_id::text, true);
    v_home := public.viewer_home();
    if v_home #>> '{visit,id}' is distinct from pg_temp.i('visit running')::text or v_home #>> '{visit,day_closed}' is distinct from 'false' then
        raise exception 'PROBE: a visit that has begun: %', v_home -> 'visit';
    end if;
    v_id := pg_temp.i('client');
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_id, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', v_id::text, true);
    v_text := public.viewer_home() #>> '{visit,day_closed}';
    update public.bookings set status = 'cancelled' where id = pg_temp.i('visit nearest');
    v_home := public.viewer_home();
    if v_text is distinct from 'false' or v_home #>> '{visit,id}' is distinct from pg_temp.i('visit later')::text or v_home #>> '{visit,day_closed}' is distinct from 'true' then
        raise exception 'PROBE: a closed day: the hold %, then %', v_text, v_home -> 'visit';
    end if;

    -- Whose access has been taken away is told nothing, and neither is nobody: the server has no person.
    for v_person in select * from (values ('blocked', 'authenticated'), (null, 'service_role')) p(who, role) loop
        v_id := pg_temp.i(v_person.who);
        perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('sub', v_id, 'role', v_person.role))::text, true), set_config('request.jwt.claim.sub', coalesce(v_id::text, ''), true);
        if public.viewer_account() is not null or public.viewer_home() is not null then
            raise exception 'PROBE: % is told % and %', coalesce(v_person.who, 'nobody'), public.viewer_account(), public.viewer_home();
        end if;
    end loop;
end;
$probe$;

select 'PROBE OK: the header and the home page are told the same as by the tables, each person about themselves only' as result;
rollback;

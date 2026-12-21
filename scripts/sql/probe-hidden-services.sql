-- Probe of 20261231540000_hidden_services_visibility.sql: who reads a service the salon switched off. Run it after the file, on a local
-- stack or on the live database. Safe to run any time: only rows it creates itself, always rolled back, sends nothing.
-- One approved business with an active service and four switched-off ones: a draft nobody booked, one the client booked, one booked as the
-- second service of a visit, and one another client booked. Prints «PROBE OK …» or stops with what differs.
--   docker exec -i <db> psql -X -U postgres -v ON_ERROR_STOP=1 -f - < scripts/sql/probe-hidden-services.sql
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '60s';

do $probe$
declare
    v_owner uuid := gen_random_uuid(); v_coowner uuid := gen_random_uuid(); v_master uuid := gen_random_uuid(); v_client uuid := gen_random_uuid();
    v_other uuid := gen_random_uuid(); v_stranger uuid := gen_random_uuid(); v_super uuid := gen_random_uuid();
    v_biz uuid := gen_random_uuid(); v_branch uuid := gen_random_uuid(); v_staff uuid := gen_random_uuid(); v_user uuid; v_actor record; i integer;
    v_service uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
    v_booking uuid[] := array[gen_random_uuid(), gen_random_uuid()];
    v_start timestamptz := ((now() at time zone 'Asia/Bishkek')::date + 3 + time '10:00') at time zone 'Asia/Bishkek'; v_got text; v_links text;
begin
    foreach v_user in array array[v_owner, v_coowner, v_master, v_client, v_other, v_stranger, v_super] loop
        insert into auth.users(id, aud, role, email) values (v_user, 'authenticated', 'authenticated', 'probe-' || v_user || '@example.invalid');
    end loop;
    insert into public.user_global_roles(user_id, role_id) select v_super, r.id from public.roles r where r.key = 'super_admin';
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    insert into public.businesses(id, owner_id, name, slug, is_approved, tz, branch_limit)
        values (v_biz, v_owner, 'Probe hidden services', 'probe-hs-' || left(v_biz::text, 8), true, 'Asia/Bishkek', 5);
    insert into public.user_roles(user_id, biz_id, role_id) select v_coowner, v_biz, r.id from public.roles r where r.key = 'owner';
    insert into public.branches(id, biz_id, name, is_active) values (v_branch, v_biz, 'Probe hidden services', true);
    insert into public.staff(id, biz_id, branch_id, full_name, user_id, is_active) values (v_staff, v_biz, v_branch, 'Probe master', v_master, true);
    insert into public.staff_branch_assignments(biz_id, staff_id, branch_id, valid_from) values (v_biz, v_staff, v_branch, (v_start at time zone 'Asia/Bishkek')::date);
    -- Every service is on while it is booked; 2 to 5 are switched off afterwards.
    for i in 1..5 loop
        insert into public.services(id, biz_id, branch_id, name_ru, name_ky, name_en, duration_min, price_from, price_to, active)
            values (v_service[i], v_biz, v_branch, 'Проба ' || i, 'Проба ' || i, 'Probe ' || i, 30, 100, 100, true);
        insert into public.service_staff(service_id, staff_id) values (v_service[i], v_staff);
    end loop;
    insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, start_at, end_at, status, client_id, client_name) values
        (v_booking[1], v_biz, v_branch, v_service[3], v_staff, v_start, v_start + interval '1 hour', 'confirmed', v_client, 'Probe client'),
        (v_booking[2], v_biz, v_branch, v_service[5], v_staff, v_start + interval '2 hours', v_start + interval '3 hours', 'confirmed', v_other, 'Probe other');
    insert into public.booking_services(booking_id, service_id, duration_min, order_index)
        values (v_booking[1], v_service[3], 30, 0), (v_booking[1], v_service[4], 30, 1) on conflict do nothing;
    update public.services set active = false where id = any(v_service[2:5]);

    for v_actor in select * from (values ('anon', null::uuid, '1', '1'), ('stranger', v_stranger, '1', '1'), ('client', v_client, '134', '134'),
                                         ('other client', v_other, '15', '15'), ('master', v_master, '12345', '12345'), ('owner', v_owner, '12345', '12345'),
                                         ('co-owner', v_coowner, '12345', '12345'), ('super', v_super, '12345', '12345')) a(who, id, services, links) loop
        perform set_config('request.jwt.claims', case when v_actor.id is null then '{"role":"anon"}'
            else jsonb_build_object('sub', v_actor.id, 'role', 'authenticated')::text end, true),
            set_config('request.jwt.claim.sub', coalesce(v_actor.id::text, ''), true),
            set_config('role', case when v_actor.id is null then 'anon' else 'authenticated' end, true);
        select coalesce(string_agg(array_position(v_service, s.id)::text, '' order by array_position(v_service, s.id)), '') into v_got
            from public.services s where s.biz_id = v_biz;
        select coalesce(string_agg(array_position(v_service, l.service_id)::text, '' order by array_position(v_service, l.service_id)), '') into v_links
            from public.service_staff l where l.service_id = any(v_service);
        perform set_config('role', 'postgres', true);
        if v_got <> v_actor.services or v_links <> v_actor.links then
            raise exception 'PROBE: % reads services % (expected %) and masters of % (expected %)', v_actor.who, v_got, v_actor.services, v_links, v_actor.links;
        end if;
    end loop;
end;
$probe$;

select 'PROBE OK: a switched-off service is read only by its business and by the client who booked it' as result;
rollback;

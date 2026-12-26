-- Probe of 20261231800000_staff_invitation_link: for the live database after the migration, and in CI on the full chain
-- (scripts/test-booking-events-db.mjs). Safe to run any time: short timeouts, only rows it creates itself (two synthetic businesses, their people and
-- cards), always rolled back at the end; it locks no existing row and sends nothing.
-- Prints «PROBE OK …» as a notice and as the result row, or stops at the first failed check.
--   docker exec -i <db> psql -X -U postgres -v ON_ERROR_STOP=1 -f - < scripts/sql/probe-staff-invitation-link.sql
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
    v_owner uuid := gen_random_uuid(); v_other_owner uuid := gen_random_uuid(); v_desk uuid := gen_random_uuid(); v_master uuid := gen_random_uuid();
    v_second uuid := gen_random_uuid(); v_invited uuid := gen_random_uuid(); v_closing uuid := gen_random_uuid(); v_team uuid := gen_random_uuid(); v_user uuid;
    v_biz uuid := gen_random_uuid(); v_other_biz uuid := gen_random_uuid(); v_branch uuid := gen_random_uuid(); v_other_branch uuid := gen_random_uuid();
    v_card uuid := gen_random_uuid(); v_card2 uuid := gen_random_uuid(); v_card3 uuid := gen_random_uuid(); v_team_card uuid := gen_random_uuid(); v_foreign uuid := gen_random_uuid();
    v_hash text[] := array(select encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex') from generate_series(1, 9));
    v_text text; v_case record; v_json jsonb;
begin
    -- Grants: nobody writes the table, nobody reads a hash, the commands are for the server.
    if (select not c.relrowsecurity from pg_class c where c.oid = 'public.staff_invitation_links'::regclass)
       or exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r
            where has_any_column_privilege(r, 'public.staff_invitation_links', 'insert,update') or has_table_privilege(r, 'public.staff_invitation_links', 'delete,truncate')
               or has_column_privilege(r, 'public.staff_invitation_links', 'token_hash', 'select'))
       or exists (select 1 from unnest(array['anon', 'authenticated']) r where has_any_column_privilege(r, 'public.staff_invitation_links', 'select'))
       or not has_column_privilege('service_role', 'public.staff_invitation_links', 'expires_at', 'select') then
        raise exception 'PROBE: grants of the table differ';
    end if;
    foreach v_text in array array['create_staff_invitation_link(uuid,uuid,uuid,text)', 'cancel_staff_invitation_link(uuid,uuid,uuid)', 'staff_invitation_link(text,uuid)',
        'accept_staff_invitation_link(text,uuid)'] loop
        if has_function_privilege('anon', 'public.' || v_text, 'execute') or has_function_privilege('authenticated', 'public.' || v_text, 'execute')
           or not has_function_privilege('service_role', 'public.' || v_text, 'execute') then
            raise exception 'PROBE: grants of % differ', v_text;
        end if;
    end loop;

    foreach v_user in array array[v_owner, v_other_owner, v_desk, v_master, v_second, v_invited, v_closing, v_team] loop
        insert into auth.users(id, aud, role, email) values (v_user, 'authenticated', 'authenticated', 'probe-' || v_user || '@example.invalid');
    end loop;
    insert into public.businesses(id, owner_id, name, slug, is_approved, tz, branch_limit) values
        (v_biz, v_owner, 'Probe links', 'probe-' || left(v_biz::text, 13), false, 'Asia/Bishkek', 5),
        (v_other_biz, v_other_owner, 'Probe other', 'probe-' || left(v_other_biz::text, 13), false, 'Asia/Bishkek', 5);
    insert into public.branches(id, biz_id, name, is_active) values (v_branch, v_biz, 'Probe hall', true), (v_other_branch, v_other_biz, 'Probe other hall', true);
    insert into public.staff(id, biz_id, branch_id, full_name, is_active, user_id) values
        (v_card, v_biz, v_branch, 'Probe master', true, null), (v_card2, v_biz, v_branch, 'Probe second', true, null), (v_card3, v_biz, v_branch, 'Probe closed', false, null),
        (v_team_card, v_biz, v_branch, 'Probe team', false, v_team), (v_foreign, v_other_biz, v_other_branch, 'Probe foreign', true, null);
    insert into public.branch_admins(branch_id, user_id) values (v_branch, v_desk);
    insert into public.account_deletion_requests(user_id, status, scheduled_for) values (v_closing, 'pending', now() + interval '30 days');

    -- Who makes a link, and for which card.
    for v_case in select * from (values
        (v_owner, v_foreign, 'STAFF_LINK_CARD_NOT_FOUND', 'a card of another business'), (v_owner, v_team_card, 'STAFF_LINK_CARD_LINKED', 'a card with an account'),
        (v_owner, v_card3, 'STAFF_LINK_CARD_CLOSED', 'a closed card'), (v_desk, v_card, 'STAFF_LINK_FORBIDDEN', 'an administrator'),
        (v_other_owner, v_card, 'STAFF_LINK_FORBIDDEN', 'the owner of another business'), (v_team, v_card, 'STAFF_LINK_FORBIDDEN', 'a master')) c(actor, card, answer, name) loop
        v_text := pg_temp.said(format('select public.create_staff_invitation_link(%L, %L, %L, %L)', v_biz, v_case.actor, v_case.card, v_hash[9]));
        if v_text is distinct from v_case.answer then raise exception 'PROBE: % gets %', v_case.name, v_text; end if;
    end loop;
    if pg_temp.said(format('select public.create_staff_invitation_link(%L, null, %L, %L)', v_biz, v_card, v_hash[9])) <> 'STAFF_LINK_FORBIDDEN' then raise exception 'PROBE: nobody makes a link'; end if;

    -- One live link per card: the second one replaces the first.
    v_json := public.create_staff_invitation_link(v_biz, v_owner, v_card, v_hash[1]);
    if (v_json ->> 'expires_at')::timestamptz not between now() + interval '6 days 23 hours' and now() + interval '7 days 1 hour' then raise exception 'PROBE: a link lives until %', v_json; end if;
    perform public.create_staff_invitation_link(v_biz, v_owner, v_card, v_hash[2]);
    if pg_temp.said(format('select public.staff_invitation_link(%L, %L)', v_hash[1], v_master)) <> 'STAFF_LINK_CANCELLED' then raise exception 'PROBE: a replaced link works'; end if;

    -- What it offers, and to whom it says no.
    v_json := public.staff_invitation_link(v_hash[2], v_master);
    if v_json is distinct from jsonb_build_object('accepted', false, 'business_name', 'Probe links', 'branch_name', 'Probe hall', 'staff_name', 'Probe master') then
        raise exception 'PROBE: the offer is %', v_json;
    end if;
    for v_case in select * from (values
        (v_owner, 'STAFF_LINK_OWN_BUSINESS', 'the owner'), (v_team, 'STAFF_LINK_ALREADY_STAFF', 'a person with a closed card here'),
        (v_closing, 'STAFF_LINK_ACCOUNT_CLOSING', 'an account that is being deleted')) c(actor, answer, name) loop
        foreach v_text in array array['staff_invitation_link', 'accept_staff_invitation_link'] loop
            if pg_temp.said(format('select public.%I(%L, %L)', v_text, v_hash[2], v_case.actor)) is distinct from v_case.answer then raise exception 'PROBE: % and %', v_case.name, v_text; end if;
        end loop;
    end loop;
    if pg_temp.said(format('select public.accept_staff_invitation_link(%L, %L)', v_hash[8], v_master)) <> 'STAFF_LINK_INVALID' then raise exception 'PROBE: an unknown link'; end if;
    if exists (select 1 from public.staff s where s.id = v_card and s.user_id is not null) then raise exception 'PROBE: a refused press has linked the card'; end if;

    -- An account was invited to the same card as well; the link is quicker.
    insert into public.staff_invitations(biz_id, staff_id, invited_user_id, invited_by) values (v_biz, v_card, v_invited, v_owner);
    v_json := public.accept_staff_invitation_link(v_hash[2], v_master);
    if (v_json ->> 'accepted')::boolean is not true or (select s.user_id from public.staff s where s.id = v_card) is distinct from v_master
       or not exists (select 1 from public.user_roles u join public.roles r on r.id = u.role_id where u.user_id = v_master and u.biz_id = v_biz and r.key = 'staff')
       or (select l.status from public.staff_invitation_links l where l.token_hash = v_hash[2]) <> 'accepted'
       or exists (select 1 from public.staff_invitations i where i.staff_id = v_card and i.status = 'pending') then
        raise exception 'PROBE: accepting is not whole: %', v_json;
    end if;
    -- Pressed again: the same person hears the same, another one nothing.
    if (public.accept_staff_invitation_link(v_hash[2], v_master) ->> 'accepted')::boolean is not true then raise exception 'PROBE: the second press differs'; end if;
    if pg_temp.said(format('select public.accept_staff_invitation_link(%L, %L)', v_hash[2], v_second)) <> 'STAFF_LINK_USED' then raise exception 'PROBE: a used link works for another person'; end if;
    if pg_temp.said(format('select public.create_staff_invitation_link(%L, %L, %L, %L)', v_biz, v_owner, v_card, v_hash[9])) <> 'STAFF_LINK_CARD_LINKED' then raise exception 'PROBE: a taken card is offered'; end if;

    -- One person, one card in a business.
    perform public.create_staff_invitation_link(v_biz, v_owner, v_card2, v_hash[3]);
    if pg_temp.said(format('select public.accept_staff_invitation_link(%L, %L)', v_hash[3], v_master)) <> 'STAFF_LINK_ALREADY_STAFF' then raise exception 'PROBE: two cards for one person'; end if;

    -- Late, taken back, closed card, a business that changed hands.
    update public.staff_invitation_links set expires_at = now() - interval '1 second' where token_hash = v_hash[3];
    if pg_temp.said(format('select public.accept_staff_invitation_link(%L, %L)', v_hash[3], v_second)) <> 'STAFF_LINK_EXPIRED' then raise exception 'PROBE: a late link works'; end if;
    perform public.create_staff_invitation_link(v_biz, v_owner, v_card2, v_hash[4]);
    if pg_temp.said(format('select public.cancel_staff_invitation_link(%L, %L, %L)', v_biz, v_desk, v_card2)) <> 'STAFF_LINK_FORBIDDEN'
       or public.cancel_staff_invitation_link(v_other_biz, v_other_owner, v_card2) or not public.cancel_staff_invitation_link(v_biz, v_owner, v_card2)
       or public.cancel_staff_invitation_link(v_biz, v_owner, v_card2)
       or pg_temp.said(format('select public.staff_invitation_link(%L, %L)', v_hash[4], v_second)) <> 'STAFF_LINK_CANCELLED' then
        raise exception 'PROBE: taking a link back';
    end if;
    perform public.create_staff_invitation_link(v_biz, v_owner, v_card2, v_hash[5]);
    update public.staff set is_active = false where id = v_card2;
    update public.staff set is_active = true where id = v_card2;
    if (select l.status from public.staff_invitation_links l where l.token_hash = v_hash[5]) <> 'cancelled' then raise exception 'PROBE: the link outlives a closed card'; end if;
    perform public.create_staff_invitation_link(v_biz, v_owner, v_card2, v_hash[6]);
    update public.businesses set owner_id = v_other_owner where id = v_biz;
    delete from public.user_roles where user_id = v_owner and biz_id = v_biz;
    if pg_temp.said(format('select public.accept_staff_invitation_link(%L, %L)', v_hash[6], v_second)) <> 'STAFF_LINK_CANCELLED' then raise exception 'PROBE: the link of a former owner works'; end if;

    raise notice 'PROBE OK staff invitation link';
end;
$probe$;

select 'PROBE OK staff invitation link' as probe;
rollback;

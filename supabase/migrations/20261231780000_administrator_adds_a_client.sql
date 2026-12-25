-- The administrator of a salon adds a client (decision of the owner, 25 December 2026; docs/ADMINISTRATOR.md).
--
-- Until now only the owner did it («Клиенты» → «Добавить клиента», public.business_clients_import of 20261231580000). Selling packages,
-- the client list, the cards, loading from a file and the export stay with the owner: there is money and everybody's number there.
--
-- public.administrator_add_client(branch, actor, name, phone) -> 'added' | 'existing' | 'team'
--   One client by name and phone, into the business of a branch the actor is an administrator of. It is a load of one row, so a known
--   number stays as it is and the team is refused the same way as for the owner; the new card keeps who added it (created_by).
--   The answer names nobody and has no key of a card. 200 attempts a day, whatever came of them: the administrator sees only the last
--   digits of the numbers, and «already a client» must not become a way to guess the rest.
-- Errors: 42501 ADMINISTRATOR_FORBIDDEN, 22023 ADMINISTRATOR_CLIENT_INVALID (no name, an unreadable phone), PT429 ADMINISTRATOR_CLIENT_LIMIT,
--   P0001 CLIENT_IMPORT_LIMIT (20000 loaded cards of the business).
--
-- public.business_admin_log has two more actions, client_added and client_known (a number that was a client already or the team's): who and
-- when, never the number or the name; kept for a year, as the opened phones. public.business_administrators is the body of 20261231300000
-- with two changes: clients_30d next to phones_30d, and the new actions stay out of the list of what was changed about administrators.
--
-- ORDER: after 20261231770000, before the site that calls it. The site before it does not see the difference.
-- Rollback: public.business_administrators of 20261231300000; drop function public.administrator_add_client(uuid, uuid, text, text);
--   delete from public.business_admin_log where action in ('client_added', 'client_known'); the check without the two; then supabase
--   migration repair --status reverted 20261231780000. The clients added stay, as after the owner's own load.
--
-- Probe after applying: scripts/sql/probe-administrators.sql (synthetic rows only, always rolled back).

begin;

set local lock_timeout = '800ms'; -- below deadlock_timeout: the migration gives way first, not a user's command
set local statement_timeout = '30s';

alter table public.business_admin_log drop constraint business_admin_log_action_check;
alter table public.business_admin_log add constraint business_admin_log_action_check check (action in (
    'invited', 'invitation_cancelled', 'accepted', 'changed', 'removed', 'left', 'phone', 'client_added', 'client_known'));
comment on table public.business_admin_log is
    'What was changed about administrators, which booking''s phone one opened and when one added a client: ids only, never the number or the name. Service functions only. 20261231300000, 20261231780000.';

create function public.administrator_add_client(p_branch uuid, p_actor uuid, p_name text, p_phone text)
returns text
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_biz uuid;
    v_name text := nullif(btrim(left(btrim(regexp_replace(coalesce(p_name, ''), '[[:cntrl:][:space:]]+', ' ', 'g')), 120)), '');
    v_phone text := public.normalize_booking_phone(left(p_phone, 60));
    v_result jsonb;
    v_answer text;
begin
    select b.biz_id into v_biz from public.branches b where b.id = p_branch and private.branch_administrator(p_actor, b.id);
    if not found then raise exception using errcode = '42501', message = 'ADMINISTRATOR_FORBIDDEN'; end if;
    if v_name is null or v_phone is null then raise exception using errcode = '22023', message = 'ADMINISTRATOR_CLIENT_INVALID'; end if;

    -- One at a time for a person, so that presses at once are all counted. Before the lock of the load, which nothing takes in the other order.
    perform pg_advisory_xact_lock(hashtextextended('administrator_client:' || p_actor::text, 0));
    if (select count(*) from public.business_admin_log l where l.actor_id = p_actor and l.action in ('client_added', 'client_known')
            and l.created_at > now() - interval '24 hours') >= 200 then
        raise exception using errcode = 'PT429', message = 'ADMINISTRATOR_CLIENT_LIMIT';
    end if;

    -- The load admits the service role, which alone may call this command.
    v_result := public.business_clients_import(v_biz, jsonb_build_array(jsonb_build_object('name', v_name, 'phone', v_phone)), true);
    v_answer := case when (v_result ->> 'added')::integer > 0 then 'added' when (v_result ->> 'team')::integer > 0 then 'team' else 'existing' end;
    if v_answer = 'added' then
        update public.business_clients c set created_by = p_actor
         where c.biz_id = v_biz and c.client_id is null and c.phone_e164 = v_phone and c.created_by is null;
    end if;

    insert into public.business_admin_log(biz_id, action, actor_id) values (v_biz, case v_answer when 'added' then 'client_added' else 'client_known' end, p_actor);
    delete from public.business_admin_log l
     where l.biz_id = v_biz and l.action in ('client_added', 'client_known') and l.created_at < now() - interval '1 year';
    return v_answer;
end;
$$;
revoke all on function public.administrator_add_client(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.administrator_add_client(uuid, uuid, text, text) to service_role;
comment on function public.administrator_add_client(uuid, uuid, text, text) is
    'An administrator adds one client by name and phone: added, existing or team, 200 attempts a day (docs/ADMINISTRATOR.md). Service role only. 20261231780000.';

create or replace function public.business_administrators(p_biz uuid, p_actor uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
    if not private.business_owner(p_actor, p_biz) then raise exception using errcode = '42501', message = 'ADMINISTRATOR_FORBIDDEN'; end if;
    return jsonb_build_object(
        'administrators', coalesce((
            select jsonb_agg(jsonb_build_object('user_id', p.user_id, 'name', private.booking_actor_name(p.user_id, p_biz),
                       'contact', (select coalesce('+' || nullif(ltrim(u.phone, '+'), ''), u.email) from auth.users u where u.id = p.user_id),
                       'all_branches', coalesce(a.all_branches, false), 'since', a.granted_at,
                       'branch_ids', coalesce((select jsonb_agg(b.id order by b.name, b.id) from public.branch_admins ba
                           join public.branches b on b.id = ba.branch_id where b.biz_id = p_biz and ba.user_id = p.user_id), '[]'::jsonb),
                       'is_master', exists (select 1 from public.staff s where s.biz_id = p_biz and s.user_id = p.user_id and s.is_active),
                       'phones_30d', (select count(distinct l.booking_id) from public.business_admin_log l where l.biz_id = p_biz and l.actor_id = p.user_id
                           and l.action = 'phone' and l.created_at > now() - interval '30 days'),
                       'clients_30d', (select count(*) from public.business_admin_log l where l.biz_id = p_biz and l.actor_id = p.user_id
                           and l.action = 'client_added' and l.created_at > now() - interval '30 days')) order by a.granted_at nulls first, p.user_id)
              from (select x.user_id from public.business_admins x where x.biz_id = p_biz
                    union select ba.user_id from public.branch_admins ba join public.branches b on b.id = ba.branch_id where b.biz_id = p_biz) p
              left join public.business_admins a on a.biz_id = p_biz and a.user_id = p.user_id), '[]'::jsonb),
        'invitations', coalesce((
            select jsonb_agg(jsonb_build_object('id', i.id, 'all_branches', i.all_branches, 'branch_ids', to_jsonb(i.branch_ids), 'expires_at', i.expires_at,
                       'for_team', i.target_user_id is not null,
                       'target_name', case when i.target_user_id is not null then private.booking_actor_name(i.target_user_id, p_biz) end) order by i.created_at, i.id)
              from public.business_admin_invitations i where i.biz_id = p_biz and i.status = 'pending' and i.expires_at > now()), '[]'::jsonb),
        'team', coalesce((
            select jsonb_agg(jsonb_build_object('user_id', s.user_id, 'name', s.full_name, 'dismissed', not s.active) order by s.active desc, s.full_name, s.user_id)
              from (select distinct on (x.user_id) x.user_id, x.full_name, x.is_active is true as active from public.staff x
                     where x.biz_id = p_biz and x.user_id is not null order by x.user_id, x.is_active is true desc, x.id) s
             where not public.finance_can_manage_business(s.user_id, p_biz)
               and not exists (select 1 from public.business_admins a where a.biz_id = p_biz and a.user_id = s.user_id)), '[]'::jsonb),
        'log', coalesce((
            select jsonb_agg(jsonb_build_object('action', l.action, 'at', l.created_at, 'actor_name', private.booking_actor_name(l.actor_id, p_biz),
                       'target_name', private.booking_actor_name(l.target_user_id, p_biz)) order by l.created_at desc, l.id)
              from (select * from public.business_admin_log x where x.biz_id = p_biz and x.action not in ('phone', 'client_added', 'client_known')
                     order by x.created_at desc, x.id limit 20) l), '[]'::jsonb));
end;
$$;

commit;

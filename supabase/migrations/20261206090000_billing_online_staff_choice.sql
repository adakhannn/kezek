-- Tariffs: the owner chooses which masters stay bookable online when the business has more active masters
-- than its plan allows (TARIFFS §4, follow-up of 20261205090000).
--
-- staff.online_pinned marks the masters the owner keeps online; the ranking of private.online_hidden_staff
-- puts them first, then the rest by when they were added (the former rule). set_online_staff (service
-- role, called by POST /api/dashboard/billing/online-staff for the owner) pins exactly the given active
-- masters of the business, at most the plan's limit, and unpins the others.

alter table public.staff add column online_pinned boolean not null default false;

create or replace function private.online_hidden_staff(p_biz uuid, p_viewer uuid)
returns uuid[]
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_limit integer;
begin
    if p_biz is null or not private.billing_launched() then
        return '{}'::uuid[];
    end if;
    if p_viewer is not null and public.schedule_actor_can_manage(p_viewer, p_biz) then
        return '{}'::uuid[];
    end if;
    select e.max_active_staff into v_limit from private.business_effective_plan(p_biz) e;
    if v_limit is null then
        return '{}'::uuid[];
    end if;
    return coalesce((
        select array_agg(ranked.id)
          from (select st.id, row_number() over (order by st.online_pinned desc, st.created_at, st.id) as rank
                  from public.staff st
                 where st.biz_id = p_biz and st.is_active is true) ranked
         where ranked.rank > v_limit), '{}'::uuid[]);
end;
$$;

revoke all on function private.online_hidden_staff(uuid, uuid) from public;

create function public.set_online_staff(p_biz uuid, p_staff_ids uuid[], p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_ids uuid[] := coalesce(p_staff_ids, '{}'::uuid[]);
    v_limit integer;
    v_found integer;
begin
    if p_biz is null or cardinality(v_ids) > 1000 then
        raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:staff_ids';
    end if;
    perform 1 from public.businesses b where b.id = p_biz for no key update;
    if not found then
        raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:biz';
    end if;
    select count(distinct st.id)::integer into v_found
      from public.staff st
     where st.biz_id = p_biz and st.is_active is true and st.id = any(v_ids);
    if v_found <> cardinality(array(select distinct unnest(v_ids))) then
        raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:staff_ids';
    end if;
    select e.max_active_staff into v_limit from private.business_effective_plan(p_biz) e;
    if v_limit is not null and v_found > v_limit then
        raise exception using errcode = 'P0001', message = format('BILLING_ONLINE_STAFF_OVER_LIMIT:%s', v_limit);
    end if;
    update public.staff st set online_pinned = (st.id = any(v_ids))
     where st.biz_id = p_biz and st.online_pinned is distinct from (st.id = any(v_ids));
    perform private.billing_event(p_biz, p_actor, 'staff.online_chosen', jsonb_build_object('staff_ids', to_jsonb(v_ids)));
    return jsonb_build_object('hidden', to_jsonb(private.online_hidden_staff(p_biz, null)));
end;
$$;

revoke all on function public.set_online_staff(uuid, uuid[], uuid) from public, anon, authenticated;
grant execute on function public.set_online_staff(uuid, uuid[], uuid) to service_role;

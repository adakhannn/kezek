-- Tariffs: database gates from the independent review of 2026-12-02.
--
-- * Paid sections cannot be bypassed with direct client writes: creating or switching on a promotion or a
--   visit package plan needs the plan's feature (the web API already checks it and answers with the plan
--   to choose; this is the backstop for direct PostgREST writes by owners and managers).
-- * staff.online_pinned (who keeps online booking) is written only by set_online_staff, not by client
--   sessions that may update other staff columns.

create function private.enforce_plan_feature()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_feature text := tg_argv[0];
    v_launched boolean;
    v_features text[];
begin
    -- Client sessions only: the server paths check the plan before writing.
    if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') not in ('anon', 'authenticated') then
        return new;
    end if;
    if new.is_active is not true or (tg_op = 'UPDATE' and old.is_active is true) then
        return new;
    end if;
    select e.launched, e.features into v_launched, v_features from private.business_effective_plan(new.biz_id) e;
    if v_launched and not (v_feature = any(coalesce(v_features, '{}'::text[]))) then
        raise exception using errcode = '42501', message = format('PLAN_FEATURE_REQUIRED:%s', v_feature);
    end if;
    return new;
end;
$$;

revoke all on function private.enforce_plan_feature() from public;

create trigger enforce_plan_feature_promotions
    before insert or update of is_active on public.branch_promotions
    for each row execute function private.enforce_plan_feature('promotions');

create trigger enforce_plan_feature_visit_packages
    before insert or update of is_active on public.visit_package_plans
    for each row execute function private.enforce_plan_feature('visit_packages');

create function private.staff_guard_online_pinned()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
    if current_user in ('anon', 'authenticated')
       and ((tg_op = 'INSERT' and new.online_pinned is true)
         or (tg_op = 'UPDATE' and new.online_pinned is distinct from old.online_pinned)) then
        raise exception 'STAFF_FIELD_READ_ONLY' using errcode = '42501';
    end if;
    return new;
end;
$$;

revoke all on function private.staff_guard_online_pinned() from public;

create trigger staff_guard_online_pinned
    before insert or update of online_pinned on public.staff
    for each row execute function private.staff_guard_online_pinned();

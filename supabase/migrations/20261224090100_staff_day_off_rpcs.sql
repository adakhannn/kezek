-- Staff day off, package P1b part 2 of 2: the RPCs (day-off contract §3.3-§3.5, §5). Tables, helpers and
-- triggers are in 20261224090000_staff_day_off.sql; read its header for the lock order and the clock.
--
-- Every RPC: SECURITY DEFINER, search_path pinned, lock_timeout 5s, EXECUTE for service_role only. The website
-- checks the session and passes the actor (as publish_staff_schedule). Expected refusals are data
-- ({ok:false, error:'DAY_OFF_…', …}); only invalid input (22023 DAY_OFF_INVALID), forbidden (42501
-- DAY_OFF_FORBIDDEN) and not found (P0002 DAY_OFF_NOT_FOUND) raise. Results are snake_case jsonb.
--
--   claim_day_off            pick (self) or assign (manager, p_force = over the group rule or the quota)
--   cancel_day_off           the master cancels his own day in the open W+1
--   release_day_off          a manager removes a day (from today on), logged
--   keep_day_off_over_rule   a manager keeps a conflicting day: forced, its places freed
--   create_staff_absence     vacation / sick day / other under the business's lock rows; with the feature off
--                            it is the plain insert of today
--   day_off_board            the master's two weeks (W, W+1)
--   day_off_team_board       the manager's week: groups, conflicts, masters
--   day_off_log_page         the journal of a week, newest first
--   update_day_off_settings, set_day_off_profile               settings and per-master mode / quota
--   claim_day_off_notifications, finish_day_off_notification  the outbox worker
--   enqueue_day_off_weekly_summaries                          Sunday 20:00 summary rows (booking cron)
--
-- Rollback: drop the functions above (signatures as created below), then 20261224090000's rollback.
begin;

-- ---------------------------------------------------------------- claim_day_off
create function public.claim_day_off(p_actor uuid, p_biz uuid, p_staff uuid, p_day date, p_mode text, p_force boolean default false)
returns jsonb
    language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare
    cfg public.day_off_settings%rowtype;
    st public.staff%rowtype;
    v_claim public.staff_day_off_claims%rowtype;
    v_force boolean := coalesce(p_force, false);
    v_week date;
    v_window jsonb;
    v_tz text;
    v_today date;
    v_next date;
    v_links private.day_off_link[];
    v_g0 uuid[];
    v_g1 uuid[];
    v_mode text;
    v_quota integer;
    v_used integer;
    v_effective jsonb;
    v_occupants jsonb;
    v_bookings jsonb;
    v_forced boolean := false;
    v_frozen boolean;
    v_time_off uuid;
    v_constraint text;
    v_message text;
    v_managers uuid[];
begin
    -- 1. Input.
    if p_actor is null or p_biz is null or p_staff is null or p_day is null or p_mode is null
       or p_mode not in ('self', 'manager') or (p_mode = 'self' and v_force) then
        raise exception using errcode = '22023', message = 'DAY_OFF_INVALID';
    end if;
    -- 2. The business has the feature on.
    select * into cfg from public.day_off_settings where biz_id = p_biz;
    if not found or not cfg.enabled then return jsonb_build_object('ok', false, 'error', 'DAY_OFF_DISABLED'); end if;
    -- 3. The master.
    select * into st from public.staff where id = p_staff and biz_id = p_biz;
    if not found then raise exception using errcode = 'P0002', message = 'DAY_OFF_NOT_FOUND'; end if;
    -- 4. Locks: the group G0 of the week (no locks) -> its lock rows in branch_id order -> the staff row ->
    --    the group G1 again; a group that grew meanwhile is stale (the website retries once).
    v_week := private.day_off_week_start(p_day);
    v_g0 := private.day_off_group_of(private.day_off_links(p_biz, v_week), st.branch_id);
    perform private.day_off_lock_branches(p_biz, v_g0);
    select * into st from public.staff where id = p_staff and biz_id = p_biz for update;
    if not found then raise exception using errcode = 'P0002', message = 'DAY_OFF_NOT_FOUND'; end if;
    v_links := private.day_off_links(p_biz, v_week);
    v_g1 := private.day_off_group_of(v_links, st.branch_id);
    if not (v_g1 <@ v_g0) then return jsonb_build_object('ok', false, 'error', 'DAY_OFF_STALE'); end if;
    -- 5. Actor.
    if p_mode = 'self' then
        if st.user_id is distinct from p_actor then raise exception using errcode = '42501', message = 'DAY_OFF_FORBIDDEN'; end if;
    elsif not public.schedule_actor_can_manage(p_actor, p_biz) then
        raise exception using errcode = '42501', message = 'DAY_OFF_FORBIDDEN';
    end if;
    if st.is_active is not true then raise exception using errcode = 'P0002', message = 'DAY_OFF_NOT_FOUND'; end if;

    v_window := private.day_off_window(p_biz);
    v_tz := v_window ->> 'time_zone';
    v_today := (v_window ->> 'today')::date;
    v_next := (v_window ->> 'next_week_start')::date;
    v_frozen := p_day < v_next;
    -- 6. Repeat: the same day again returns the claim.
    select * into v_claim from public.staff_day_off_claims where staff_id = p_staff and day = p_day and status = 'active';
    if found then
        return jsonb_build_object('ok', true, 'claim_id', v_claim.id, 'day', v_claim.day, 'repeat', true, 'forced', v_claim.forced,
            'frozen', v_frozen, 'group_branch_ids', to_jsonb(v_g1));
    end if;
    -- 7. Mode (self only).
    select coalesce(pr.mode, cfg.default_mode), coalesce(pr.quota_per_week, cfg.default_quota)
      into v_mode, v_quota
      from (select 1) one left join public.staff_day_off_profile pr on pr.staff_id = p_staff;
    if p_mode = 'self' and (v_mode = 'fixed' or v_quota = 0) then
        return jsonb_build_object('ok', false, 'error', 'DAY_OFF_MODE_FIXED', 'mode', v_mode, 'quota', v_quota);
    end if;
    -- 8. Window, in businesses.tz.
    if p_day < v_today then return jsonb_build_object('ok', false, 'error', 'DAY_OFF_PAST'); end if;
    if p_mode = 'self' then
        if v_frozen then
            return jsonb_build_object('ok', false, 'error', 'DAY_OFF_FROZEN', 'freezes_at', v_week::timestamp at time zone v_tz);
        end if;
        if p_day >= v_next + 7 then
            return jsonb_build_object('ok', false, 'error', 'DAY_OFF_NOT_OPEN', 'opens_at', ((v_week - 7) + cfg.opens_at) at time zone v_tz);
        end if;
        if not (v_window ->> 'is_open')::boolean then
            return jsonb_build_object('ok', false, 'error', 'DAY_OFF_NOT_OPEN', 'opens_at', v_window -> 'opens_at');
        end if;
    end if;
    -- 9. A working day of the master (an absence, a closed branch or no schedule is not).
    v_effective := public.schedule_effective_day(p_staff, p_day);
    if coalesce(v_effective ->> 'source', '') not in ('week', 'day', 'legacy')
       or coalesce(jsonb_typeof(v_effective -> 'intervals') <> 'array' or jsonb_array_length(v_effective -> 'intervals') = 0, true) then
        return jsonb_build_object('ok', false, 'error', 'DAY_OFF_NOT_WORKING_DAY', 'source', v_effective ->> 'source');
    end if;
    -- 10. Quota of the day's week.
    select count(*) into v_used from public.staff_day_off_claims
     where staff_id = p_staff and status = 'active' and day between v_week and v_week + 6;
    if v_used >= v_quota then
        if p_mode = 'self' or not v_force then
            return jsonb_build_object('ok', false, 'error', 'DAY_OFF_QUOTA', 'quota', v_quota, 'used', v_used, 'week_start', v_week);
        end if;
        v_forced := true;
    end if;
    -- 11. The group's place on that day.
    select o.occupants into v_occupants from private.day_off_occupancy(p_biz, v_links, v_g1, p_day, p_day, p_staff) o;
    if v_occupants is not null then
        if p_mode = 'self' or not v_force then
            return jsonb_build_object('ok', false, 'error', 'DAY_OFF_TAKEN', 'occupants', v_occupants);
        end if;
        v_forced := true;
    end if;
    -- 12. Bookings: never forced. Read after the staff lock, so every committed booking is seen and every
    --     later one waits for this transaction and then meets the absence (20261223090000).
    v_bookings := private.day_off_bookings(p_biz, p_staff, p_day, v_tz);
    if v_bookings is not null then
        return jsonb_build_object('ok', false, 'error', 'DAY_OFF_HAS_BOOKINGS', 'bookings', v_bookings);
    end if;
    -- 13. Write: time off (its guard re-checks bookings under the same staff lock), claim, places.
    begin
        insert into public.staff_time_off (biz_id, staff_id, date_from, date_to, kind, created_by)
        values (p_biz, p_staff, p_day, p_day, 'day_off', p_actor) returning id into v_time_off;
        insert into public.staff_day_off_claims (biz_id, staff_id, day, status, source, forced, time_off_id, created_by)
        values (p_biz, p_staff, p_day, 'active', p_mode, v_forced, v_time_off, p_actor) returning * into v_claim;
        if not v_forced then
            insert into public.day_off_places (claim_id, biz_id, branch_id, day)
            select v_claim.id, p_biz, b, p_day from unnest(v_g1) b order by b;
        end if;
    exception
        when raise_exception then
            get stacked diagnostics v_message = message_text;
            if v_message = 'SCHEDULE_BOOKING_CONFLICT' then
                return jsonb_build_object('ok', false, 'error', 'DAY_OFF_HAS_BOOKINGS',
                    'bookings', coalesce(private.day_off_bookings(p_biz, p_staff, p_day, v_tz), '[]'::jsonb));
            end if;
            raise;
        when unique_violation then
            get stacked diagnostics v_constraint = constraint_name;
            if v_constraint = 'day_off_places_branch_day' then
                select o.occupants into v_occupants from private.day_off_occupancy(p_biz, v_links, v_g1, p_day, p_day, p_staff) o;
                return jsonb_build_object('ok', false, 'error', 'DAY_OFF_TAKEN', 'occupants', coalesce(v_occupants, '[]'::jsonb));
            end if;
            raise;
    end;
    insert into public.staff_day_off_log (biz_id, claim_id, staff_id, day, action, actor, actor_is_manager, frozen, forced)
    values (p_biz, v_claim.id, p_staff, p_day, case p_mode when 'self' then 'picked' else 'assigned' end, p_actor,
            p_mode = 'manager', v_frozen, v_forced);
    if p_mode = 'manager' then
        perform private.day_off_enqueue(p_biz, 'assigned_by_manager', v_claim.id, jsonb_build_object('day', p_day, 'staffId', p_staff),
            array_remove(array[st.user_id], p_actor), 'assigned:' || v_claim.id);
        if v_frozen then
            v_managers := private.day_off_manager_ids(p_biz);
            perform private.day_off_enqueue(p_biz, 'frozen_week_changed', v_claim.id,
                jsonb_build_object('day', p_day, 'staffId', p_staff, 'action', 'assigned'),
                array_remove(array[st.user_id] || v_managers, p_actor), 'frozen:' || v_claim.id || ':assigned');
        end if;
    end if;
    return jsonb_build_object('ok', true, 'claim_id', v_claim.id, 'day', p_day, 'repeat', false, 'forced', v_forced,
        'frozen', v_frozen, 'group_branch_ids', to_jsonb(v_g1));
end;
$$;

-- Active bookings of the master on a local day (confirmed, paid or a live hold, not over yet), at most 20:
-- [{id, start_at, end_at, service_name, client_name}] or null.
create function private.day_off_bookings(p_biz uuid, p_staff uuid, p_day date, p_tz text) returns jsonb
    language sql stable set search_path = pg_catalog, public
as $$
    select jsonb_agg(jsonb_build_object('id', x.id, 'start_at', x.start_at, 'end_at', x.end_at, 'service_name', x.service_name,
                                        'client_name', x.client_name) order by x.start_at, x.id)
    from (select b.id, b.start_at, b.end_at, s.name_ru as service_name, coalesce(nullif(b.client_name, ''), p.full_name) as client_name
          from public.bookings b
          left join public.services s on s.id = b.service_id
          left join public.profiles p on p.id = b.client_id
          where b.staff_id = p_staff and b.biz_id = p_biz and b.end_at > now()
            and (b.status::text in ('confirmed', 'paid') or (b.status::text = 'hold' and b.expires_at > now()))
            and b.start_at < ((p_day + 1)::timestamp at time zone p_tz) and b.end_at > (p_day::timestamp at time zone p_tz)
          order by b.start_at, b.id
          limit 20) x
$$;
revoke all on function private.day_off_bookings(uuid, uuid, date, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- cancel / release / keep
create function public.cancel_day_off(p_actor uuid, p_biz uuid, p_staff uuid, p_claim uuid)
returns jsonb
    language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare st public.staff%rowtype; v_claim public.staff_day_off_claims%rowtype; v_window jsonb; v_next date; v_week date; v_tz text;
begin
    if p_actor is null or p_biz is null or p_staff is null or p_claim is null then
        raise exception using errcode = '22023', message = 'DAY_OFF_INVALID';
    end if;
    if not exists (select 1 from public.day_off_settings where biz_id = p_biz and enabled) then
        return jsonb_build_object('ok', false, 'error', 'DAY_OFF_DISABLED');
    end if;
    select * into st from public.staff where id = p_staff and biz_id = p_biz for update;
    if not found then raise exception using errcode = 'P0002', message = 'DAY_OFF_NOT_FOUND'; end if;
    if st.user_id is distinct from p_actor then raise exception using errcode = '42501', message = 'DAY_OFF_FORBIDDEN'; end if;
    if st.is_active is not true then raise exception using errcode = 'P0002', message = 'DAY_OFF_NOT_FOUND'; end if;
    select * into v_claim from public.staff_day_off_claims where id = p_claim for update;
    if not found or v_claim.staff_id <> p_staff or v_claim.biz_id <> p_biz or v_claim.status <> 'active' then
        return jsonb_build_object('ok', false, 'error', 'DAY_OFF_NOT_FOUND');
    end if;
    v_window := private.day_off_window(p_biz);
    v_next := (v_window ->> 'next_week_start')::date;
    v_tz := v_window ->> 'time_zone';
    v_week := private.day_off_week_start(v_claim.day);
    if v_claim.day < v_next then
        return jsonb_build_object('ok', false, 'error', 'DAY_OFF_FROZEN', 'freezes_at', v_week::timestamp at time zone v_tz);
    end if;
    if v_claim.day >= v_next + 7 then
        return jsonb_build_object('ok', false, 'error', 'DAY_OFF_NOT_OPEN',
            'opens_at', ((v_week - 7) + (select s.opens_at from public.day_off_settings s where s.biz_id = p_biz)) at time zone v_tz);
    end if;
    if not (v_window ->> 'is_open')::boolean then
        return jsonb_build_object('ok', false, 'error', 'DAY_OFF_NOT_OPEN', 'opens_at', v_window -> 'opens_at');
    end if;
    perform private.day_off_close_claim(v_claim.id, p_actor, 'self');
    insert into public.staff_day_off_log (biz_id, claim_id, staff_id, day, action, actor, actor_is_manager, frozen, forced)
    values (p_biz, v_claim.id, p_staff, v_claim.day, 'cancelled', p_actor, false, false, v_claim.forced);
    perform private.day_off_notify_freed(p_biz, v_claim.id, p_staff, v_claim.day, v_window);
    return jsonb_build_object('ok', true, 'claim_id', v_claim.id, 'day', v_claim.day);
end;
$$;

-- Locks staff -> claim for the manager commands; null when the claim is not an active one of the business.
create function private.day_off_lock_claim(p_biz uuid, p_claim uuid) returns public.staff_day_off_claims
    language plpgsql volatile set search_path = pg_catalog, public
as $$
declare v_staff uuid; v_claim public.staff_day_off_claims%rowtype;
begin
    select c.staff_id into v_staff from public.staff_day_off_claims c where c.id = p_claim and c.biz_id = p_biz;
    if not found then return null; end if;
    perform 1 from public.staff where id = v_staff for update;
    select * into v_claim from public.staff_day_off_claims where id = p_claim for update;
    if not found or v_claim.status <> 'active' or v_claim.staff_id <> v_staff then return null; end if;
    return v_claim;
end;
$$;
revoke all on function private.day_off_lock_claim(uuid, uuid) from public, anon, authenticated, service_role;

create function public.release_day_off(p_actor uuid, p_biz uuid, p_claim uuid)
returns jsonb
    language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare v_claim public.staff_day_off_claims%rowtype; v_window jsonb; v_frozen boolean; v_user uuid;
begin
    if p_actor is null or p_biz is null or p_claim is null then
        raise exception using errcode = '22023', message = 'DAY_OFF_INVALID';
    end if;
    if not exists (select 1 from public.day_off_settings where biz_id = p_biz and enabled) then
        return jsonb_build_object('ok', false, 'error', 'DAY_OFF_DISABLED');
    end if;
    if not public.schedule_actor_can_manage(p_actor, p_biz) then
        raise exception using errcode = '42501', message = 'DAY_OFF_FORBIDDEN';
    end if;
    v_claim := private.day_off_lock_claim(p_biz, p_claim);
    if v_claim.id is null then return jsonb_build_object('ok', false, 'error', 'DAY_OFF_NOT_FOUND'); end if;
    v_window := private.day_off_window(p_biz);
    if v_claim.day < (v_window ->> 'today')::date then return jsonb_build_object('ok', false, 'error', 'DAY_OFF_PAST'); end if;
    v_frozen := v_claim.day < (v_window ->> 'next_week_start')::date;
    perform private.day_off_close_claim(v_claim.id, p_actor, 'manager');
    insert into public.staff_day_off_log (biz_id, claim_id, staff_id, day, action, actor, actor_is_manager, frozen, forced)
    values (p_biz, v_claim.id, v_claim.staff_id, v_claim.day, 'released', p_actor, true, v_frozen, v_claim.forced);
    select st.user_id into v_user from public.staff st where st.id = v_claim.staff_id;
    perform private.day_off_enqueue(p_biz, 'released_by_manager', v_claim.id,
        jsonb_build_object('day', v_claim.day, 'staffId', v_claim.staff_id), array_remove(array[v_user], p_actor), 'released:' || v_claim.id);
    if v_frozen then
        perform private.day_off_enqueue(p_biz, 'frozen_week_changed', v_claim.id,
            jsonb_build_object('day', v_claim.day, 'staffId', v_claim.staff_id, 'action', 'released'),
            array_remove(array[v_user] || private.day_off_manager_ids(p_biz), p_actor), 'frozen:' || v_claim.id || ':released');
    end if;
    perform private.day_off_notify_freed(p_biz, v_claim.id, v_claim.staff_id, v_claim.day, v_window);
    return jsonb_build_object('ok', true, 'claim_id', v_claim.id, 'day', v_claim.day);
end;
$$;

create function public.keep_day_off_over_rule(p_actor uuid, p_biz uuid, p_claim uuid)
returns jsonb
    language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare v_claim public.staff_day_off_claims%rowtype; v_window jsonb; v_frozen boolean; v_places integer; v_user uuid;
begin
    if p_actor is null or p_biz is null or p_claim is null then
        raise exception using errcode = '22023', message = 'DAY_OFF_INVALID';
    end if;
    if not exists (select 1 from public.day_off_settings where biz_id = p_biz and enabled) then
        return jsonb_build_object('ok', false, 'error', 'DAY_OFF_DISABLED');
    end if;
    if not public.schedule_actor_can_manage(p_actor, p_biz) then
        raise exception using errcode = '42501', message = 'DAY_OFF_FORBIDDEN';
    end if;
    v_claim := private.day_off_lock_claim(p_biz, p_claim);
    if v_claim.id is null then return jsonb_build_object('ok', false, 'error', 'DAY_OFF_NOT_FOUND'); end if;
    delete from public.day_off_places where claim_id = v_claim.id;
    get diagnostics v_places = row_count;
    if v_claim.forced and v_places = 0 then return jsonb_build_object('ok', true, 'claim_id', v_claim.id); end if;
    update public.staff_day_off_claims set forced = true where id = v_claim.id;
    v_window := private.day_off_window(p_biz);
    v_frozen := v_claim.day < (v_window ->> 'next_week_start')::date;
    insert into public.staff_day_off_log (biz_id, claim_id, staff_id, day, action, actor, actor_is_manager, frozen, forced)
    values (p_biz, v_claim.id, v_claim.staff_id, v_claim.day, 'kept_over_rule', p_actor, true, v_frozen, true);
    if v_frozen and v_claim.day >= (v_window ->> 'today')::date then
        select st.user_id into v_user from public.staff st where st.id = v_claim.staff_id;
        perform private.day_off_enqueue(p_biz, 'frozen_week_changed', v_claim.id,
            jsonb_build_object('day', v_claim.day, 'staffId', v_claim.staff_id, 'action', 'kept'),
            array_remove(array[v_user] || private.day_off_manager_ids(p_biz), p_actor), 'frozen:' || v_claim.id || ':kept');
    end if;
    return jsonb_build_object('ok', true, 'claim_id', v_claim.id);
end;
$$;

-- ---------------------------------------------------------------- create_staff_absence
create function public.create_staff_absence(p_actor uuid, p_biz uuid, p_staff uuid, p_from date, p_to date, p_reason text,
                                            p_confirm_over_rule boolean default false)
returns jsonb
    language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare
    st public.staff%rowtype;
    v_window jsonb;
    v_today date;
    v_current date;
    v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
    v_enabled boolean;
    v_days jsonb;
    v_occupied jsonb := '[]'::jsonb;
    v_week date;
    v_links private.day_off_link[];
    v_group uuid[];
    v_row public.staff_time_off%rowtype;
    v_over jsonb := '[]'::jsonb;
begin
    if p_actor is null or p_biz is null or p_staff is null or p_from is null or p_to is null then
        raise exception using errcode = '22023', message = 'DAY_OFF_INVALID';
    end if;
    if not public.schedule_actor_can_manage(p_actor, p_biz) then
        raise exception using errcode = '42501', message = 'DAY_OFF_FORBIDDEN';
    end if;
    if not exists (select 1 from public.staff where id = p_staff and biz_id = p_biz and is_active) then
        raise exception using errcode = 'P0002', message = 'DAY_OFF_NOT_FOUND';
    end if;
    v_window := private.day_off_window(p_biz);
    v_today := (v_window ->> 'today')::date;
    v_current := (v_window ->> 'current_week_start')::date;
    if p_from < v_today or p_to < p_from or p_to - p_from > 365 or length(coalesce(p_reason, '')) > 240 then
        raise exception using errcode = '22023', message = 'DAY_OFF_INVALID';
    end if;
    v_enabled := exists (select 1 from public.day_off_settings where biz_id = p_biz and enabled);
    if v_enabled then
        -- 1. Every lock row of the business (a vacation spans weeks whose groups differ), then the master.
        perform private.day_off_lock_branches(p_biz, array(select b.id from public.branches b where b.biz_id = p_biz));
        select * into st from public.staff where id = p_staff and biz_id = p_biz for update;
        if not found or st.is_active is not true then raise exception using errcode = 'P0002', message = 'DAY_OFF_NOT_FOUND'; end if;
        -- 2. The master's own picked days in the range.
        select jsonb_agg(c.day order by c.day) into v_days from public.staff_day_off_claims c
         where c.staff_id = p_staff and c.status = 'active' and c.day between p_from and p_to;
        if v_days is not null then return jsonb_build_object('ok', false, 'error', 'DAY_OFF_OVERLAP', 'days', v_days); end if;
        -- 3. Days the master's group is occupied: full occupancy in W and W+1, claims and places later on
        --    (the group of W+1 stands for later weeks).
        v_week := private.day_off_week_start(p_from);
        while v_week <= least(private.day_off_week_start(p_to), v_current + 7) loop
            v_links := private.day_off_links(p_biz, v_week);
            v_group := private.day_off_group_of(v_links, st.branch_id);
            v_occupied := v_occupied || coalesce((select jsonb_agg(jsonb_build_object('date', o.day, 'occupants', o.occupants) order by o.day)
                from private.day_off_occupancy(p_biz, v_links, v_group, greatest(p_from, v_week), least(p_to, v_week + 6), p_staff) o), '[]'::jsonb);
            v_week := v_week + 7;
        end loop;
        if p_to >= v_current + 14 then
            if v_links is null or v_week <> v_current + 14 then
                v_links := private.day_off_links(p_biz, v_current + 7);
                v_group := private.day_off_group_of(v_links, st.branch_id);
            end if;
            v_occupied := v_occupied || coalesce((select jsonb_agg(jsonb_build_object('date', o.day, 'occupants', o.occupants) order by o.day)
                from private.day_off_occupancy(p_biz, v_links, v_group, greatest(p_from, v_current + 14), p_to, p_staff, false, false) o), '[]'::jsonb);
        end if;
        if jsonb_array_length(v_occupied) > 0 then
            if not coalesce(p_confirm_over_rule, false) then
                return jsonb_build_object('ok', false, 'error', 'DAY_OFF_OCCUPIED', 'days', v_occupied);
            end if;
            select coalesce(jsonb_agg(d -> 'date'), '[]'::jsonb) into v_over from jsonb_array_elements(v_occupied) d;
        end if;
    end if;
    -- 4. The absence (guard_staff_absence_booking: overlaps and bookings raise as before).
    insert into public.staff_time_off (biz_id, staff_id, date_from, date_to, reason, kind, created_by)
    values (p_biz, p_staff, p_from, p_to, v_reason, 'absence', p_actor) returning * into v_row;
    if jsonb_array_length(v_over) > 0 then
        insert into public.staff_day_off_log (biz_id, staff_id, day, action, actor, actor_is_manager, frozen, forced, details)
        values (p_biz, p_staff, p_from, 'absence_over_rule', p_actor, true, p_from < (v_window ->> 'next_week_start')::date, true,
                jsonb_build_object('date_from', p_from, 'date_to', p_to,
                    'days', (select coalesce(jsonb_agg(e), '[]'::jsonb) from (select e from jsonb_array_elements(v_over) e limit 60) x)));
    end if;
    return jsonb_build_object('ok', true, 'id', v_row.id, 'date_from', v_row.date_from, 'date_to', v_row.date_to, 'reason', v_row.reason,
        'kind', v_row.kind, 'created_at', v_row.created_at, 'cancelled_at', v_row.cancelled_at, 'over_rule_days', v_over);
end;
$$;

-- ---------------------------------------------------------------- boards
-- {key, branches: [{id, name}], via: [{staff_id, name}]} of a group in one week's links.
create function private.day_off_group_json(p_links private.day_off_link[], p_group uuid[]) returns jsonb
    language sql stable set search_path = pg_catalog, public
as $$
    select jsonb_build_object(
        'key', (select string_agg(g::text, ',' order by g) from unnest(p_group) g),
        'branches', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) order by b.id), '[]'::jsonb)
                     from public.branches b where b.id = any(p_group)),
        'via', (select coalesce(jsonb_agg(jsonb_build_object('staff_id', st.id, 'name', st.full_name) order by st.full_name, st.id), '[]'::jsonb)
                from public.staff st
                where st.id in (select l.staff_id from unnest(p_links) l
                                where l.home_branch_id = any(p_group) and l.has_hours and l.branch_id <> l.home_branch_id)))
$$;
revoke all on function private.day_off_group_json(private.day_off_link[], uuid[]) from public, anon, authenticated, service_role;

create function public.day_off_board(p_actor uuid, p_biz uuid, p_staff uuid)
returns jsonb
    language plpgsql stable security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare
    st public.staff%rowtype;
    v_enabled boolean; v_mode text; v_quota integer;
    v_window jsonb; v_tz text; v_today date; v_current date; v_next date; v_open boolean;
    v_week date; v_links private.day_off_link[]; v_group uuid[]; v_used integer; v_editable boolean;
    v_weeks jsonb := '[]'::jsonb; v_days jsonb;
begin
    if p_actor is null or p_biz is null or p_staff is null then
        raise exception using errcode = '22023', message = 'DAY_OFF_INVALID';
    end if;
    select * into st from public.staff where id = p_staff and biz_id = p_biz;
    if not found then raise exception using errcode = 'P0002', message = 'DAY_OFF_NOT_FOUND'; end if;
    if st.user_id is distinct from p_actor and not public.schedule_actor_can_manage(p_actor, p_biz) then
        raise exception using errcode = '42501', message = 'DAY_OFF_FORBIDDEN';
    end if;
    select coalesce(s.enabled, false), coalesce(pr.mode, s.default_mode, 'fixed'), coalesce(pr.quota_per_week, s.default_quota, 1)
      into v_enabled, v_mode, v_quota
      from (select 1) one
      left join public.day_off_settings s on s.biz_id = p_biz
      left join public.staff_day_off_profile pr on pr.staff_id = p_staff;
    v_window := private.day_off_window(p_biz);
    v_tz := v_window ->> 'time_zone';
    v_today := (v_window ->> 'today')::date;
    v_current := (v_window ->> 'current_week_start')::date;
    v_next := (v_window ->> 'next_week_start')::date;
    v_open := (v_window ->> 'is_open')::boolean;
    foreach v_week in array array[v_current, v_next] loop
        v_links := private.day_off_links(p_biz, v_week);
        v_group := case when st.is_active then private.day_off_group_of(v_links, st.branch_id) end;
        select count(*) into v_used from public.staff_day_off_claims
         where staff_id = p_staff and status = 'active' and day between v_week and v_week + 6;
        v_editable := v_week = v_next and v_open;
        select jsonb_agg(cell order by d) into v_days from (
            select dd.d,
                   jsonb_build_object(
                       'date', dd.d, 'iso_weekday', extract(isodow from dd.d)::int, 'state', x.state,
                       'occupants', coalesce(o.occupants, '[]'::jsonb),
                       'mine', case when c.id is not null then jsonb_build_object('claim_id', c.id, 'source', c.source, 'forced', c.forced) end,
                       'bookings_count', bk.n,
                       'can_pick', x.state = 'free' and v_enabled and v_mode = 'pick' and v_quota > 0 and v_used < v_quota and v_editable,
                       'can_cancel', x.state = 'mine' and v_enabled and v_editable) as cell
            from (select v_week + i as d from generate_series(0, 6) i) dd
            left join public.staff_day_off_claims c on c.staff_id = p_staff and c.status = 'active' and c.day = dd.d
            left join lateral (select oc.occupants, oc.total from private.day_off_occupancy(p_biz, v_links, coalesce(v_group, '{}'), dd.d, dd.d, p_staff) oc) o on true
            cross join lateral (select public.schedule_effective_day(p_staff, dd.d) as e) eff
            cross join lateral (select count(*)::int as n from public.bookings b
                                where b.staff_id = p_staff and b.biz_id = p_biz and b.end_at > now()
                                  and (b.status::text in ('confirmed', 'paid') or (b.status::text = 'hold' and b.expires_at > now()))
                                  and b.start_at < ((dd.d + 1)::timestamp at time zone v_tz) and b.end_at > (dd.d::timestamp at time zone v_tz)) bk
            cross join lateral (select case
                when c.id is not null then 'mine'
                when dd.d < v_today then 'past'
                when coalesce(eff.e ->> 'source', '') not in ('week', 'day', 'legacy')
                     or coalesce(jsonb_typeof(eff.e -> 'intervals') <> 'array' or jsonb_array_length(eff.e -> 'intervals') = 0, true) then 'not_working'
                when dd.d < v_next then 'frozen'
                when not v_open and dd.d < v_next + 7 then 'not_open'
                when coalesce(o.total, 0) >= 2 then 'over_rule'
                when coalesce(o.total, 0) = 1 then 'taken'
                when bk.n > 0 then 'has_bookings'
                else 'free' end as state) x
        ) cells;
        v_weeks := v_weeks || jsonb_build_array(jsonb_build_object('week_start', v_week, 'editable', v_editable, 'used', v_used,
            'group', case when v_group is not null then private.day_off_group_json(v_links, v_group) end, 'days', v_days));
    end loop;
    return jsonb_build_object('enabled', v_enabled, 'mode', v_mode, 'quota_per_week', v_quota, 'window', v_window, 'weeks', v_weeks);
end;
$$;

create function public.day_off_team_board(p_actor uuid, p_biz uuid, p_week_start date)
returns jsonb
    language plpgsql stable security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare
    cfg record;
    v_window jsonb; v_links private.day_off_link[];
    v_key text; v_group uuid[];
    v_groups jsonb := '[]'::jsonb; v_conflicts jsonb := '[]'::jsonb; v_days jsonb; v_staff jsonb;
begin
    if p_actor is null or p_biz is null or p_week_start is null or extract(isodow from p_week_start) <> 1 then
        raise exception using errcode = '22023', message = 'DAY_OFF_INVALID';
    end if;
    if not public.schedule_actor_can_manage(p_actor, p_biz) then
        raise exception using errcode = '42501', message = 'DAY_OFF_FORBIDDEN';
    end if;
    select coalesce(s.enabled, false) as enabled, coalesce(s.opens_at, time '10:00') as opens_at,
           coalesce(s.default_mode, 'fixed') as default_mode, coalesce(s.default_quota, 1) as default_quota
      into cfg from (select 1) one left join public.day_off_settings s on s.biz_id = p_biz;
    v_window := private.day_off_window(p_biz);
    v_links := private.day_off_links(p_biz, p_week_start);
    for v_key in select distinct g.group_key from private.day_off_link_groups(v_links) g order by g.group_key loop
        v_group := string_to_array(v_key, ',')::uuid[];
        select jsonb_agg(jsonb_build_object('date', dd.d,
                   'branch_closed', not exists (select 1 from public.branches b
                        join public.branch_working_hours wh on wh.branch_id = b.id and wh.biz_id = p_biz
                             and wh.day_of_week = extract(dow from dd.d)::int
                        where b.id = any(v_group) and b.is_active
                          and jsonb_typeof(wh.intervals) = 'array' and jsonb_array_length(wh.intervals) > 0),
                   'conflict', coalesce(o.unforced, 0) >= 2,
                   'occupants', coalesce(o.occupants, '[]'::jsonb)) order by dd.d)
          into v_days
          from (select p_week_start + i as d from generate_series(0, 6) i) dd
          left join private.day_off_occupancy(p_biz, v_links, v_group, p_week_start, p_week_start + 6, null, true) o on o.day = dd.d;
        v_conflicts := v_conflicts || coalesce((select jsonb_agg(jsonb_build_object('date', e -> 'date', 'group_key', v_key, 'occupants', e -> 'occupants')
                                                  order by e ->> 'date')
                                                from jsonb_array_elements(v_days) e where (e ->> 'conflict')::boolean), '[]'::jsonb);
        v_groups := v_groups || jsonb_build_array(private.day_off_group_json(v_links, v_group) || jsonb_build_object(
            'staff_ids', (select coalesce(jsonb_agg(distinct l.staff_id), '[]'::jsonb) from unnest(v_links) l where l.home_branch_id = any(v_group)),
            'days', v_days));
    end loop;
    select coalesce(jsonb_agg(jsonb_build_object(
               'staff_id', st.id, 'name', st.full_name,
               'mode', coalesce(pr.mode, cfg.default_mode), 'mode_is_default', pr.mode is null,
               'quota_per_week', coalesce(pr.quota_per_week, cfg.default_quota), 'quota_is_default', pr.quota_per_week is null,
               'used', (select count(*) from public.staff_day_off_claims c
                        where c.staff_id = st.id and c.status = 'active' and c.day between p_week_start and p_week_start + 6),
               'has_fixed_days_off', coalesce(pr.mode, cfg.default_mode) = 'pick' and exists (
                    select 1 from unnest(v_links) l
                    join public.branches b on b.id = l.home_branch_id and b.is_active
                    join public.branch_working_hours wh on wh.branch_id = l.home_branch_id and wh.biz_id = p_biz
                         and wh.day_of_week = extract(dow from l.day)::int
                    where l.staff_id = st.id and l.source in ('week', 'day', 'legacy') and not l.has_hours
                      and jsonb_typeof(wh.intervals) = 'array' and jsonb_array_length(wh.intervals) > 0))
             order by st.full_name, st.id), '[]'::jsonb)
      into v_staff
      from public.staff st left join public.staff_day_off_profile pr on pr.staff_id = st.id
     where st.biz_id = p_biz and st.is_active;
    return jsonb_build_object('enabled', cfg.enabled,
        'settings', jsonb_build_object('enabled', cfg.enabled, 'opens_at', to_char(cfg.opens_at, 'HH24:MI'),
                                       'default_mode', cfg.default_mode, 'default_quota', cfg.default_quota),
        'window', v_window, 'week_start', p_week_start, 'frozen', p_week_start < (v_window ->> 'next_week_start')::date,
        'groups', v_groups, 'conflicts', v_conflicts, 'staff', v_staff);
end;
$$;

-- ---------------------------------------------------------------- log
-- Rows about the days of the week, plus settings/mode/quota changes made from the week before it to its end.
create function public.day_off_log_page(p_actor uuid, p_biz uuid, p_week_start date, p_before_id bigint default null, p_limit integer default 50)
returns jsonb
    language plpgsql stable security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare v_tz text; v_items jsonb; v_count integer; v_last bigint;
begin
    if p_actor is null or p_biz is null or p_week_start is null or extract(isodow from p_week_start) <> 1
       or p_limit is null or p_limit not between 1 and 100 then
        raise exception using errcode = '22023', message = 'DAY_OFF_INVALID';
    end if;
    if not public.schedule_actor_can_manage(p_actor, p_biz) then
        raise exception using errcode = '42501', message = 'DAY_OFF_FORBIDDEN';
    end if;
    select coalesce(b.tz, 'Asia/Bishkek') into v_tz from public.businesses b where b.id = p_biz;
    v_tz := coalesce(v_tz, 'Asia/Bishkek');
    select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'at', x.at, 'action', x.action, 'staff_id', x.staff_id,
               'staff_name', x.staff_name, 'day', x.day, 'actor_name', x.actor_name, 'actor_is_manager', x.actor_is_manager,
               'frozen', x.frozen, 'forced', x.forced) order by x.id desc), '[]'::jsonb),
           count(*), min(x.id)
      into v_items, v_count, v_last
      from (select l.id, l.at, l.action, l.staff_id, st.full_name as staff_name, l.day, l.actor_is_manager, l.frozen, l.forced,
                   case when l.actor is null then null else coalesce(
                       (select a.full_name from public.staff a where a.biz_id = p_biz and a.user_id = l.actor
                         order by a.is_active desc nulls last, a.created_at limit 1),
                       (select p.full_name from public.profiles p where p.id = l.actor)) end as actor_name
              from public.staff_day_off_log l
              left join public.staff st on st.id = l.staff_id
             where l.biz_id = p_biz and (p_before_id is null or l.id < p_before_id)
               and ((l.day between p_week_start and p_week_start + 6)
                    or (l.day is null and l.at >= ((p_week_start - 7)::timestamp at time zone v_tz)
                        and l.at < ((p_week_start + 7)::timestamp at time zone v_tz)))
             order by l.id desc
             limit p_limit) x;
    return jsonb_build_object('items', v_items, 'next_before', case when v_count = p_limit then v_last end);
end;
$$;

-- ---------------------------------------------------------------- settings and profiles
-- Null arguments keep the current value. Returns the settings ({enabled, opens_at "HH:MI", default_mode, default_quota}).
create function public.update_day_off_settings(p_actor uuid, p_biz uuid, p_enabled boolean, p_default_mode text, p_default_quota smallint)
returns jsonb
    language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare v_old public.day_off_settings%rowtype; v_new public.day_off_settings%rowtype; v_existed boolean;
begin
    if p_actor is null or p_biz is null or (p_default_mode is not null and p_default_mode not in ('fixed', 'pick'))
       or (p_default_quota is not null and p_default_quota not between 0 and 7) then
        raise exception using errcode = '22023', message = 'DAY_OFF_INVALID';
    end if;
    if not public.schedule_actor_can_manage(p_actor, p_biz) then
        raise exception using errcode = '42501', message = 'DAY_OFF_FORBIDDEN';
    end if;
    if not exists (select 1 from public.businesses where id = p_biz) then
        raise exception using errcode = 'P0002', message = 'DAY_OFF_NOT_FOUND';
    end if;
    insert into public.day_off_settings (biz_id, updated_by) values (p_biz, p_actor) on conflict (biz_id) do nothing;
    v_existed := not found;
    select * into v_old from public.day_off_settings where biz_id = p_biz for update;
    update public.day_off_settings set
        enabled = coalesce(p_enabled, enabled),
        default_mode = coalesce(p_default_mode, default_mode),
        default_quota = coalesce(p_default_quota, default_quota),
        updated_by = p_actor, updated_at = now()
    where biz_id = p_biz returning * into v_new;
    if v_new.enabled is distinct from v_old.enabled or v_new.default_mode is distinct from v_old.default_mode
       or v_new.default_quota is distinct from v_old.default_quota or not v_existed then
        insert into public.staff_day_off_log (biz_id, action, actor, actor_is_manager, details)
        values (p_biz, 'settings_changed', p_actor, true, jsonb_build_object(
            'from', case when v_existed then jsonb_build_object('enabled', v_old.enabled, 'default_mode', v_old.default_mode, 'default_quota', v_old.default_quota) end,
            'to', jsonb_build_object('enabled', v_new.enabled, 'default_mode', v_new.default_mode, 'default_quota', v_new.default_quota)));
    end if;
    return jsonb_build_object('enabled', v_new.enabled, 'opens_at', to_char(v_new.opens_at, 'HH24:MI'),
        'default_mode', v_new.default_mode, 'default_quota', v_new.default_quota);
end;
$$;

-- p_set_mode / p_set_quota say which value changes; a null value means the business default. Locks the
-- masters' staff rows in id order (a claim reads the mode and quota under its own staff lock).
create function public.set_day_off_profile(p_actor uuid, p_biz uuid, p_staff_ids uuid[], p_set_mode boolean, p_mode text,
                                           p_set_quota boolean, p_quota smallint)
returns jsonb
    language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare v_ids uuid[]; v_found integer; v_id uuid; v_old public.staff_day_off_profile%rowtype; v_had boolean; v_set_mode boolean;
        v_set_quota boolean; v_new_mode text; v_new_quota smallint;
begin
    v_set_mode := coalesce(p_set_mode, false);
    v_set_quota := coalesce(p_set_quota, false);
    select coalesce(array_agg(distinct i order by i), '{}') into v_ids from unnest(coalesce(p_staff_ids, '{}')) i where i is not null;
    if p_actor is null or p_biz is null or cardinality(v_ids) = 0 or cardinality(v_ids) > 200
       or cardinality(v_ids) <> cardinality(coalesce(p_staff_ids, '{}'))
       or (v_set_mode and p_mode is not null and p_mode not in ('fixed', 'pick'))
       or (v_set_quota and p_quota is not null and p_quota not between 0 and 7) then
        raise exception using errcode = '22023', message = 'DAY_OFF_INVALID';
    end if;
    if not exists (select 1 from public.day_off_settings where biz_id = p_biz and enabled) then
        return jsonb_build_object('ok', false, 'error', 'DAY_OFF_DISABLED');
    end if;
    if not public.schedule_actor_can_manage(p_actor, p_biz) then
        raise exception using errcode = '42501', message = 'DAY_OFF_FORBIDDEN';
    end if;
    select count(*) into v_found from (select 1 from public.staff where id = any(v_ids) and biz_id = p_biz order by id for update) s;
    if v_found <> cardinality(v_ids) then raise exception using errcode = 'P0002', message = 'DAY_OFF_NOT_FOUND'; end if;
    foreach v_id in array v_ids loop
        select * into v_old from public.staff_day_off_profile where staff_id = v_id;
        v_had := found;
        v_new_mode := case when v_set_mode then p_mode else v_old.mode end;
        v_new_quota := case when v_set_quota then p_quota else v_old.quota_per_week end;
        insert into public.staff_day_off_profile (staff_id, biz_id, mode, quota_per_week, updated_by)
        values (v_id, p_biz, v_new_mode, v_new_quota, p_actor)
        on conflict (staff_id) do update set mode = excluded.mode, quota_per_week = excluded.quota_per_week,
            updated_by = excluded.updated_by, updated_at = now();
        if v_new_mode is distinct from (case when v_had then v_old.mode end) then
            insert into public.staff_day_off_log (biz_id, staff_id, action, actor, actor_is_manager, details)
            values (p_biz, v_id, 'mode_changed', p_actor, true, jsonb_build_object('from', v_old.mode, 'to', v_new_mode));
        end if;
        if v_new_quota is distinct from (case when v_had then v_old.quota_per_week end) then
            insert into public.staff_day_off_log (biz_id, staff_id, action, actor, actor_is_manager, details)
            values (p_biz, v_id, 'quota_changed', p_actor, true, jsonb_build_object('from', v_old.quota_per_week, 'to', v_new_quota));
        end if;
    end loop;
    return jsonb_build_object('ok', true, 'updated', cardinality(v_ids));
end;
$$;

-- ---------------------------------------------------------------- outbox worker (as the shift outbox)
create function public.claim_day_off_notifications(p_limit integer default 20, p_lease_seconds integer default 90, p_id uuid default null)
returns setof public.day_off_notification_outbox
    language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'OUTBOX_FORBIDDEN';
    end if;
    if p_limit is null or p_limit not between 1 and 100 or p_lease_seconds is null or p_lease_seconds not between 10 and 600 then
        raise exception using errcode = '22023', message = 'OUTBOX_ARGUMENT_INVALID';
    end if;
    return query
    update public.day_off_notification_outbox o set
        status = 'processing', lease_token = gen_random_uuid(),
        lease_expires_at = now() + make_interval(secs => p_lease_seconds),
        attempts = least(o.attempts + 1, 100), updated_at = now()
    where o.id in (
        select c.id from public.day_off_notification_outbox c
        where (p_id is null or c.id = p_id)
          and ((c.status = 'pending' and c.next_attempt_at <= now())
            or (c.status = 'processing' and c.lease_expires_at < now()))
        order by c.next_attempt_at, c.id
        limit p_limit
        for update skip locked)
    returning o.*;
end;
$$;

-- p_outcome: sent | skipped | retry | failed; a retry waits 5 min x 2^(attempt-1), at most 12 h; 8 attempts.
create function public.finish_day_off_notification(p_id uuid, p_lease_token uuid, p_outcome text, p_error text default null,
                                                   p_sent_user_ids uuid[] default '{}')
returns text
    language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare v_row public.day_off_notification_outbox%rowtype; v_status text;
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'OUTBOX_FORBIDDEN';
    end if;
    if p_outcome is null or p_outcome not in ('sent', 'skipped', 'retry', 'failed') then
        raise exception using errcode = '22023', message = 'OUTBOX_ARGUMENT_INVALID';
    end if;
    select * into v_row from public.day_off_notification_outbox where id = p_id for update;
    if not found or v_row.status <> 'processing' or v_row.lease_token is distinct from p_lease_token then
        raise exception using errcode = '40001', message = 'OUTBOX_LEASE_LOST';
    end if;
    v_status := case when p_outcome = 'retry' and v_row.attempts >= 8 then 'failed'
        when p_outcome = 'retry' then 'pending' else p_outcome end;
    update public.day_off_notification_outbox set
        status = v_status,
        sent_user_ids = (select coalesce(array_agg(distinct u), '{}') from unnest(sent_user_ids || coalesce(p_sent_user_ids, '{}')) u
            where u = any(recipient_user_ids)),
        next_attempt_at = case when v_status = 'pending'
            then now() + least(interval '12 hours', interval '5 minutes' * power(2, greatest(v_row.attempts - 1, 0))) else next_attempt_at end,
        lease_token = null, lease_expires_at = null,
        last_error = case when v_status in ('sent', 'skipped') then null else left(p_error, 200) end,
        sent_at = case when v_status = 'sent' then now() else sent_at end,
        updated_at = now()
    where id = p_id;
    return v_status;
end;
$$;

-- Businesses with the feature on whose local time is Sunday [20:00, 24:00): one weekly_summary row for the
-- next week (dedupe summary:<biz>:<next Monday>). Returns the number of rows queued.
create function public.enqueue_day_off_weekly_summaries(p_limit integer default 200)
returns integer
    language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare v_biz record; v_count integer := 0; v_next date;
begin
    if p_limit is null or p_limit not between 1 and 1000 then
        raise exception using errcode = '22023', message = 'DAY_OFF_INVALID';
    end if;
    for v_biz in
        select b.id, (private.day_off_now() at time zone coalesce(b.tz, 'Asia/Bishkek')) as local_now
        from public.day_off_settings s join public.businesses b on b.id = s.biz_id
        where s.enabled
          and extract(isodow from private.day_off_now() at time zone coalesce(b.tz, 'Asia/Bishkek')) = 7
          and (private.day_off_now() at time zone coalesce(b.tz, 'Asia/Bishkek'))::time >= time '20:00'
          and not exists (select 1 from public.day_off_notification_outbox o
                          where o.dedupe_key = 'summary:' || b.id || ':' || ((private.day_off_now() at time zone coalesce(b.tz, 'Asia/Bishkek'))::date + 1))
        order by b.id
        limit p_limit
    loop
        v_next := v_biz.local_now::date + 1;
        perform private.day_off_enqueue(v_biz.id, 'weekly_summary', null, jsonb_build_object('weekStart', v_next),
            private.day_off_manager_ids(v_biz.id), 'summary:' || v_biz.id || ':' || v_next);
        if exists (select 1 from public.day_off_notification_outbox o where o.dedupe_key = 'summary:' || v_biz.id || ':' || v_next) then
            v_count := v_count + 1;
        end if;
    end loop;
    return v_count;
end;
$$;

-- ---------------------------------------------------------------- grants: service role only
do $$
declare f text;
begin
    foreach f in array array[
        'public.claim_day_off(uuid, uuid, uuid, date, text, boolean)',
        'public.cancel_day_off(uuid, uuid, uuid, uuid)',
        'public.release_day_off(uuid, uuid, uuid)',
        'public.keep_day_off_over_rule(uuid, uuid, uuid)',
        'public.create_staff_absence(uuid, uuid, uuid, date, date, text, boolean)',
        'public.day_off_board(uuid, uuid, uuid)',
        'public.day_off_team_board(uuid, uuid, date)',
        'public.day_off_log_page(uuid, uuid, date, bigint, integer)',
        'public.update_day_off_settings(uuid, uuid, boolean, text, smallint)',
        'public.set_day_off_profile(uuid, uuid, uuid[], boolean, text, boolean, smallint)',
        'public.claim_day_off_notifications(integer, integer, uuid)',
        'public.finish_day_off_notification(uuid, uuid, text, text, uuid[])',
        'public.enqueue_day_off_weekly_summaries(integer)'] loop
        execute format('revoke all on function %s from public, anon, authenticated', f);
        execute format('grant execute on function %s to service_role', f);
    end loop;
end;
$$;

commit;

-- Walk-in queue fixes after the architecture review of step 1 (docs/WALK_IN_QUEUE.md §16, step 2), after
-- 20261213090000 and 20261213090100 (both applied on production; never edit them, redefine here).
--
-- 1. The cron no longer judges a ticket by the planned end of its booking (a master who runs late would see
--    the next waiting client cancelled and messaged). walk_in_expire_due ends a waiting ticket only after
--    two hours without any queue activity of the master that day and two hours past its planned start; a
--    called one 30 minutes after the call timeout when the master has done nothing in the queue for 30
--    minutes. After closing tickets it pulls the rest forward and sends «Вы следующий».
-- 2. The reception and a master put an account into a queue only when it already booked with this
--    business or its confirmed phone/e-mail is the one typed at the desk (find_accounts_by_contact, the
--    lookup of /api/users/search): WALK_IN_CLIENT_UNKNOWN otherwise. A ticket added at the desk does not
--    count for the client's own rules: one active own ticket in all of Kezek (the unique index now covers
--    client_app/client_web tickets; one active ticket per account per business stays), 3 own joins a day,
--    the 7-day block after 2 «Не подошёл».
-- 3. «Позвать следующего» and the end of a master's day check the actor against the branch the master works
--    in that day (resolve_staff_day, transfers), not the home branch.
-- 4. «Any master» locks and evaluates only the masters of the branch (home branch or working there today),
--    not every master of the business.
-- 5. «Готово» on a called ticket whose booking stayed in the future (4.3) moves the booking to the time the
--    visit took when that is free, else cancels it so the future time is free again (answer released =
--    true). The pull-forward does not place anyone at «now» while the master serves a visit past its
--    planned end, and starts after the end of a called or serving visit.
-- 6. The same Idempotency-Key with a different request answers WALK_IN_REQUEST_CONFLICT (request_hash).
-- 7. walk_in_earliest_fit takes the time zone of resolve_staff_day (the business zone when it has none).
-- 8. walk_in_close_staff_day('shift_closed') ends only tickets of days whose shift is closed (closing an old
--    shift late does not end today's queue); the web calls it when a shift is closed.
--
-- Rollback: re-run the definitions of private.walk_in_earliest_fit, private.walk_in_client_refusal,
-- private.walk_in_pull_forward, public.walk_in_preview, public.walk_in_join, public.walk_in_command,
-- public.walk_in_call_next, public.walk_in_close_staff_day and public.walk_in_expire_due from
-- 20261213090000 (supabase/generated/function-definitions.sql before this file); drop function
-- private.walk_in_staff_branch(uuid, date), private.walk_in_request_hash(text, jsonb, uuid); drop index
-- public.walk_in_queue_entries_client_own_active_idx, public.walk_in_queue_entries_client_biz_active_idx;
-- create unique index walk_in_queue_entries_client_active_idx on public.walk_in_queue_entries (client_id)
-- where status in ('waiting', 'called', 'serving') and client_id is not null (fails while one account
-- holds two active tickets: close one first); alter table public.walk_in_queue_entries drop column
-- request_hash. Re-running this file changes nothing.
begin;

set local lock_timeout = '5s';

alter table public.walk_in_queue_entries add column if not exists request_hash text
    check (request_hash is null or request_hash ~ '^[0-9a-f]{32}$');
comment on column public.walk_in_queue_entries.request_hash is
    'md5 of the request behind request_id (origin, business, branch, master, services, client); a repeat of the key with another request is WALK_IN_REQUEST_CONFLICT. NULL for tickets made before 20261214090000.';

-- One active own ticket per account in all of Kezek; one active ticket per account in a business.
drop index if exists public.walk_in_queue_entries_client_active_idx;
create unique index if not exists walk_in_queue_entries_client_own_active_idx on public.walk_in_queue_entries (client_id)
    where status in ('waiting', 'called', 'serving') and client_id is not null and origin in ('client_app', 'client_web');
create unique index if not exists walk_in_queue_entries_client_biz_active_idx on public.walk_in_queue_entries (biz_id, client_id)
    where status in ('waiting', 'called', 'serving') and client_id is not null;

-- The branch the master works in on p_day (resolve_staff_day: schedule, transfers), else the home branch.
create or replace function private.walk_in_staff_branch(p_staff uuid, p_day date)
returns uuid
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select coalesce((select d.branch_id from public.resolve_staff_day(p_staff, p_day) d where d.branch_id is not null limit 1),
                    (select s.branch_id from public.staff s where s.id = p_staff));
$$;

-- The fingerprint of a join request (what a replay of the same Idempotency-Key must repeat).
create or replace function private.walk_in_request_hash(p_origin text, p_payload jsonb, p_client uuid)
returns text
language sql
immutable
security definer
set search_path = pg_catalog, public
as $$
    select md5(jsonb_build_object(
        'origin', p_origin,
        'biz_id', p_payload->'biz_id', 'branch_id', p_payload->'branch_id',
        'staff_id', nullif(p_payload->>'staff_id', ''), 'service_ids', p_payload->'service_ids',
        'client_id', p_client,
        'client_name', case when p_origin in ('reception', 'staff') then nullif(btrim(p_payload->>'client_name'), '') end,
        'client_phone', case when p_origin in ('reception', 'staff') then nullif(btrim(p_payload->>'client_phone'), '') end,
        'client_email', case when p_origin in ('reception', 'staff') then nullif(lower(btrim(p_payload->>'client_email')), '') end)::text);
$$;

create or replace function private.walk_in_earliest_fit(p_staff uuid, p_branch uuid, p_day date, p_from timestamptz,
    p_minutes integer, p_exclude uuid default null)
returns timestamptz
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_tz text;
    v_day record;
    v_from timestamptz;
    v_len interval;
    v_start timestamptz;
begin
    if p_staff is null or p_branch is null or p_day is null or p_from is null or not isfinite(p_from)
        or p_minutes is null or p_minutes not between 1 and 1440 then
        return null;
    end if;
    select * into v_day from public.resolve_staff_day(p_staff, p_day) limit 1;
    if not found or v_day.branch_id is distinct from p_branch then return null; end if;
    -- The zone the working day is written in (the branch's on a transfer), else the business zone.
    v_tz := nullif(btrim(v_day.tz), '');
    if v_tz is null then
        select private.walk_in_business_tz(s.biz_id) into v_tz from public.staff s where s.id = p_staff;
    end if;
    if v_tz is null then return null; end if;
    v_len := make_interval(mins => p_minutes);
    v_from := date_trunc('minute', p_from);
    if v_from < p_from then v_from := v_from + interval '1 minute'; end if;
    with work as (
        select ((p_day + (w->>'start')::time) at time zone v_tz) as a, ((p_day + (w->>'end')::time) at time zone v_tz) as z
          from jsonb_array_elements(coalesce(v_day.intervals, '[]'::jsonb)) w
    ), pauses as (
        select ((p_day + (w->>'start')::time) at time zone v_tz) as a, ((p_day + (w->>'end')::time) at time zone v_tz) as z
          from jsonb_array_elements(coalesce(v_day.breaks, '[]'::jsonb)) w
    ), busy as (
        select b.start_at as a, b.end_at as z
          from public.bookings b
         where b.staff_id = p_staff
           and b.id is distinct from p_exclude
           and (b.status in ('confirmed', 'paid') or (b.status = 'hold' and b.expires_at > now()))
           and b.end_at > v_from
           and b.start_at < ((p_day + 1)::timestamp at time zone v_tz)
    ), candidates as (
        select v_from as c
        union select a from work
        union select z from pauses
        union select z from busy
    )
    select c.c into v_start
      from candidates c
     where c.c >= v_from
       and exists (select 1 from work w where w.a <= c.c and w.z >= c.c + v_len)
       and not exists (select 1 from pauses p where tstzrange(p.a, p.z, '[)') && tstzrange(c.c, c.c + v_len, '[)'))
       and not exists (select 1 from busy x where tstzrange(x.a, x.z, '[)') && tstzrange(c.c, c.c + v_len, '[)'))
     order by c.c
     limit 1;
    return v_start;
end;
$$;

-- The client's own rules. Only own tickets (client_app / client_web) count: a ticket the reception or a
-- master added must not lock the account out of queues elsewhere. In this business any active ticket is
-- «already queued».
create or replace function private.walk_in_client_refusal(p_biz uuid, p_client uuid, p_day date)
returns text
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
    if exists (select 1 from public.walk_in_queue_entries e
                where e.client_id = p_client and e.status in ('waiting', 'called', 'serving')
                  and (e.origin in ('client_app', 'client_web') or e.biz_id = p_biz)) then
        return 'already_queued';
    end if;
    if (select count(*) from public.walk_in_queue_entries e
         where e.client_id = p_client and e.origin in ('client_app', 'client_web')
           and e.status = 'skipped' and e.closed_at > now() - interval '30 days') >= 2
       and exists (select 1 from public.walk_in_queue_entries e
                    where e.client_id = p_client and e.origin in ('client_app', 'client_web')
                      and e.status = 'skipped' and e.closed_at > now() - interval '7 days') then
        return 'blocked';
    end if;
    if (select count(*) from public.walk_in_queue_entries e
         where e.client_id = p_client and e.origin in ('client_app', 'client_web') and e.queue_day = p_day) >= 3 then
        return 'daily_limit';
    end if;
    return null;
end;
$$;

-- Pull the waiting tickets forward (the caller holds the staff row lock), in queue order, never later and
-- never another booking. Not before the end of a called or serving visit; nothing at all while the master
-- serves a visit past its planned end (busy for an unknown time).
create or replace function private.walk_in_pull_forward(p_staff uuid, p_day date)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    r record;
    v_prev timestamptz;
    v_busy_until timestamptz;
    v_overrun boolean;
    v_len interval;
    v_new timestamptz;
    v_moved integer := 0;
begin
    select max(b.end_at), coalesce(bool_or(e.status = 'serving' and b.end_at <= now()), false)
      into v_busy_until, v_overrun
      from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id
     where e.staff_id = p_staff and e.queue_day = p_day and e.status in ('called', 'serving');
    if v_overrun then return 0; end if;
    v_prev := greatest(now(), coalesce(v_busy_until, now()));
    for r in select b.id as booking_id, b.start_at, b.end_at, b.branch_id
               from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id
              where e.staff_id = p_staff and e.queue_day = p_day and e.status = 'waiting' and b.status = 'confirmed'
              order by b.start_at, e.joined_at, e.id
    loop
        v_len := r.end_at - r.start_at;
        v_new := private.walk_in_earliest_fit(p_staff, r.branch_id, p_day, v_prev,
            (extract(epoch from v_len) / 60)::integer, r.booking_id);
        if v_new is not null and v_new < r.start_at then
            update public.bookings set start_at = v_new, end_at = v_new + v_len where id = r.booking_id;
            v_prev := v_new + v_len;
            v_moved := v_moved + 1;
        else
            v_prev := greatest(v_prev, r.end_at);
        end if;
    end loop;
    return v_moved;
end;
$$;

create or replace function public.walk_in_preview(p_biz uuid, p_branch uuid, p_staff uuid, p_service_ids uuid[], p_actor uuid, p_origin text)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_as text := case when p_origin in ('client_app', 'client_web') then 'client' else p_origin end;
    v_biz public.businesses;
    v_day date;
    v_services jsonb;
    v_options jsonb;
    v_reason text;
    v_best jsonb;
begin
    if p_biz is null or p_branch is null or p_actor is null or v_as not in ('client', 'reception', 'staff')
        or (v_as = 'staff' and p_staff is null) then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
    end if;
    if not exists (select 1 from public.branches br where br.id = p_branch and br.biz_id = p_biz and br.is_active is true) then
        raise exception using errcode = 'P0002', message = 'WALK_IN_NOT_FOUND';
    end if;
    if v_as <> 'client' then
        perform private.walk_in_assert_actor(p_biz, p_branch, p_staff, p_actor, v_as);
    end if;
    v_services := private.walk_in_services(p_biz, p_branch, p_service_ids);
    select * into v_biz from public.businesses where id = p_biz;
    v_day := private.walk_in_business_day(p_biz);
    if v_biz.is_approved is not true or v_biz.walk_in_queue_mode = 'off' or (v_as = 'client' and v_biz.walk_in_queue_mode <> 'clients') then
        v_reason := 'disabled';
    elsif v_as = 'client' then
        v_reason := private.walk_in_client_refusal(p_biz, p_actor, v_day);
    end if;
    if v_reason is not null then
        return jsonb_build_object('staff_id', p_staff, 'available', false, 'reason', v_reason, 'eta_start', null,
            'position', null, 'waiting_count', null, 'options', '[]'::jsonb);
    end if;
    select coalesce(jsonb_agg(private.walk_in_evaluate(p_biz, p_branch, st.id, v_services, v_as, v_day) order by st.id), '[]'::jsonb)
      into v_options
      from public.staff st
     where st.biz_id = p_biz and st.is_active is true
       and (st.id = p_staff
            or (p_staff is null and (st.branch_id = p_branch or private.walk_in_staff_branch(st.id, v_day) = p_branch)));
    if p_staff is not null then
        v_best := coalesce(v_options->0, jsonb_build_object('staff_id', p_staff, 'available', false, 'reason', 'staff_unavailable',
            'eta_start', null, 'position', null, 'waiting_count', null));
        return v_best || jsonb_build_object('options', '[]'::jsonb);
    end if;
    -- Only masters who work in this branch today are options of «any master».
    select coalesce(jsonb_agg(o), '[]'::jsonb) into v_options
      from jsonb_array_elements(v_options) o where o->>'reason' is distinct from 'not_working_today' and o->>'reason' is distinct from 'staff_unavailable';
    return private.walk_in_pick(p_biz, v_options) || jsonb_build_object('options', v_options);
end;
$$;

-- Takes a place in the queue (see 20261213090000). p_payload: {biz_id, branch_id, staff_id | null,
-- service_ids[], client_id, client_name, client_phone, client_email, lat, lon, accuracy_m}; client fields
-- only for the reception and the master (an account only when it booked with the business before or its
-- confirmed phone / e-mail is the one given), the position only for a client.
create or replace function public.walk_in_join(p_request_id uuid, p_payload jsonb, p_actor uuid, p_origin text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_as text := case when p_origin in ('client_app', 'client_web') then 'client' else p_origin end;
    v_existing public.walk_in_queue_entries;
    v_biz public.businesses;
    v_biz_id uuid;
    v_branch uuid;
    v_staff uuid;
    v_service_ids uuid[];
    v_services jsonb;
    v_client uuid;
    v_name text;
    v_phone text;
    v_email text;
    v_phone_e164 text;
    v_hash text;
    v_day date;
    v_candidates uuid[];
    v_options jsonb;
    v_best jsonb;
    v_reason text;
    v_start timestamptz;
    v_minutes integer;
    v_booking uuid;
    v_entry uuid;
    v_lat double precision;
    v_lon double precision;
    v_accuracy double precision;
    v_branch_lat double precision;
    v_branch_lon double precision;
    v_distance double precision;
begin
    if p_request_id is null or p_actor is null or p_payload is null or jsonb_typeof(p_payload) <> 'object'
        or octet_length(p_payload::text) > 8192 or p_origin is null or v_as not in ('client', 'reception', 'staff') then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
    end if;
    begin
        v_biz_id := (p_payload->>'biz_id')::uuid;
        v_branch := (p_payload->>'branch_id')::uuid;
        v_staff := nullif(p_payload->>'staff_id', '')::uuid;
        if jsonb_typeof(p_payload->'service_ids') <> 'array' then raise exception 'INVALID_WALK_IN_REQUEST'; end if;
        select array_agg(x::uuid order by o) into v_service_ids from jsonb_array_elements_text(p_payload->'service_ids') with ordinality s(x, o);
        if v_as <> 'client' then
            v_client := nullif(p_payload->>'client_id', '')::uuid;
            v_name := nullif(btrim(p_payload->>'client_name'), '');
            v_phone := nullif(btrim(p_payload->>'client_phone'), '');
            v_email := nullif(btrim(p_payload->>'client_email'), '');
        else
            v_lat := (p_payload->>'lat')::double precision;
            v_lon := (p_payload->>'lon')::double precision;
            v_accuracy := (p_payload->>'accuracy_m')::double precision;
        end if;
    exception when others then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
    end;
    v_hash := private.walk_in_request_hash(p_origin, p_payload, case when v_as = 'client' then p_actor else v_client end);

    -- One request at a time per key; a repeat answers what the first one did, another request is refused.
    perform pg_advisory_xact_lock(hashtextextended('walk_in_join:' || p_request_id::text, 0));
    select * into v_existing from public.walk_in_queue_entries where request_id = p_request_id;
    if found then
        if v_existing.created_by is distinct from p_actor
            or (v_existing.request_hash is not null and v_existing.request_hash is distinct from v_hash) then
            raise exception using errcode = 'P0001', message = 'WALK_IN_REQUEST_CONFLICT';
        end if;
        return jsonb_build_object('entry', private.walk_in_entry_view(v_existing.id, v_as = 'client'), 'replayed', true);
    end if;

    if v_biz_id is null or v_branch is null or (v_as = 'staff' and v_staff is null)
        or length(coalesce(v_name, '')) > 100 or length(coalesce(v_phone, '')) > 32 or length(coalesce(v_email, '')) > 254 then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
    end if;
    if not exists (select 1 from public.branches br where br.id = v_branch and br.biz_id = v_biz_id and br.is_active is true) then
        raise exception using errcode = 'P0002', message = 'WALK_IN_NOT_FOUND';
    end if;
    if v_as = 'client' then
        v_client := p_actor;
    else
        perform private.walk_in_assert_actor(v_biz_id, v_branch, v_staff, p_actor, v_as);
        v_phone_e164 := public.normalize_booking_phone(v_phone);
        if v_client is not null then
            -- Only a client of this business, or the account whose confirmed contact was typed at the desk.
            if not exists (select 1 from public.bookings b where b.biz_id = v_biz_id and b.client_id = v_client)
               and not exists (select 1 from public.find_accounts_by_contact(v_email, ltrim(v_phone_e164, '+')) f
                                where f.id = v_client and (v_email is not null or v_phone_e164 is not null)) then
                raise exception using errcode = '22023', message = 'WALK_IN_CLIENT_UNKNOWN';
            end if;
            v_name := null;
            v_phone := null;
            v_phone_e164 := null;
        end if;
    end if;
    select * into v_biz from public.businesses where id = v_biz_id;
    if v_biz.is_approved is not true or v_biz.walk_in_queue_mode = 'off' or (v_as = 'client' and v_biz.walk_in_queue_mode <> 'clients') then
        raise exception using errcode = 'P0001', message = 'WALK_IN_DISABLED';
    end if;
    v_services := private.walk_in_services(v_biz_id, v_branch, v_service_ids);
    v_day := private.walk_in_business_day(v_biz_id);

    if v_as = 'client' then
        -- Near the branch (the formula and accuracy allowance of opening a shift, 20261208090000).
        select br.lat, br.lon into v_branch_lat, v_branch_lon from public.branches br where br.id = v_branch;
        if v_biz.walk_in_join_radius_m is not null and v_branch_lat is not null and v_branch_lon is not null then
            if v_lat is null or v_lon is null or v_lat not between -90 and 90 or v_lon not between -180 and 180 then
                raise exception using errcode = 'P0001', message = 'WALK_IN_LOCATION_REQUIRED';
            end if;
            if v_accuracy is not null and (v_accuracy < 0 or v_accuracy > 1000) then
                raise exception using errcode = 'P0001', message = 'WALK_IN_LOCATION_IMPRECISE';
            end if;
            v_distance := 2 * 6371000 * asin(sqrt(
                power(sin(radians(v_lat - v_branch_lat) / 2), 2)
                + cos(radians(v_branch_lat)) * cos(radians(v_lat)) * power(sin(radians(v_lon - v_branch_lon) / 2), 2)));
            if v_distance - least(coalesce(v_accuracy, 0), 150) > v_biz.walk_in_join_radius_m then
                raise exception using errcode = 'P0001',
                    message = format('WALK_IN_TOO_FAR:%s:%s', (round(v_distance / 50) * 50)::integer, v_biz.walk_in_join_radius_m);
            end if;
        end if;
        v_reason := private.walk_in_client_refusal(v_biz_id, v_client, v_day);
        if v_reason is not null then
            raise exception using errcode = 'P0001', message = 'WALK_IN_' || upper(v_reason);
        end if;
    elsif (v_client is not null and exists (select 1 from public.walk_in_queue_entries e
                                              where e.biz_id = v_biz_id and e.client_id = v_client
                                                and e.status in ('waiting', 'called', 'serving')))
       or (v_phone_e164 is not null and exists (select 1 from public.walk_in_queue_entries e
                                                  where e.biz_id = v_biz_id and e.client_phone_e164 = v_phone_e164
                                                    and e.status in ('waiting', 'called', 'serving'))) then
        raise exception using errcode = 'P0001', message = 'WALK_IN_ALREADY_QUEUED';
    end if;

    -- The masters of this branch (home branch or working here today), locked in id order (the staff row is
    -- the lock of every booking command).
    select array_agg(st.id order by st.id) into v_candidates
      from public.staff st
     where st.biz_id = v_biz_id and st.is_active is true
       and (st.id = v_staff
            or (v_staff is null and (st.branch_id = v_branch or private.walk_in_staff_branch(st.id, v_day) = v_branch)));
    if v_candidates is null then
        raise exception using errcode = 'P0001', message = case when v_staff is null then 'WALK_IN_NO_STAFF_AVAILABLE' else 'WALK_IN_STAFF_UNAVAILABLE' end;
    end if;
    perform 1 from public.staff st where st.id = any(v_candidates) order by st.id for update;
    select coalesce(jsonb_agg(private.walk_in_evaluate(v_biz_id, v_branch, c, v_services, v_as, v_day) order by c), '[]'::jsonb)
      into v_options from unnest(v_candidates) c;
    if v_staff is not null then
        v_best := v_options->0;
    else
        select coalesce(jsonb_agg(o), '[]'::jsonb) into v_options
          from jsonb_array_elements(v_options) o where o->>'reason' is distinct from 'not_working_today' and o->>'reason' is distinct from 'staff_unavailable';
        v_best := private.walk_in_pick(v_biz_id, v_options);
    end if;
    if not (v_best->>'available')::boolean then
        raise exception using errcode = 'P0001', message = 'WALK_IN_' || upper(v_best->>'reason');
    end if;
    v_staff := (v_best->>'staff_id')::uuid;
    v_start := (v_best->>'eta_start')::timestamptz;
    select sum((s->>'duration_min')::integer) into v_minutes from jsonb_array_elements(v_services) s;

    insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source,
                                client_id, client_name, client_phone)
    values (v_biz_id, v_branch, (v_services->0->>'service_id')::uuid, v_staff, v_start, v_start + make_interval(mins => v_minutes),
            'confirmed', 'walk_in', v_client, case when v_client is null then v_name end, case when v_client is null then v_phone end)
    returning id into v_booking;
    if jsonb_array_length(v_services) > 1 then
        insert into public.booking_services(booking_id, service_id, duration_min, order_index)
            select v_booking, (s->>'service_id')::uuid, (s->>'duration_min')::integer, (s->>'order_index')::integer
              from jsonb_array_elements(v_services) s;
    end if;
    begin
        insert into public.walk_in_queue_entries(biz_id, branch_id, staff_id, booking_id, queue_day, client_id, client_phone_e164,
                                                 origin, created_by, request_id, request_hash)
        values (v_biz_id, v_branch, v_staff, v_booking, v_day, v_client, case when v_client is null then v_phone_e164 end,
                p_origin, p_actor, p_request_id, v_hash)
        returning id into v_entry;
    exception when unique_violation then
        raise exception using errcode = 'P0001', message = 'WALK_IN_ALREADY_QUEUED';
    end;
    if v_as = 'client' then
        perform private.walk_in_enqueue(v_booking, 'queue_joined');
    end if;
    return jsonb_build_object('entry', private.walk_in_entry_view(v_entry, v_as = 'client'), 'replayed', false);
end;
$$;

-- A transition of one ticket (see 20261213090000). The result: {entry, changed, moved, conflict,
-- notify_event_id, released}; released = «Готово» cancelled a booking that stayed in the future because the
-- visit took another booking's time (4.3), so that future time is free again.
create or replace function public.walk_in_command(p_entry_id uuid, p_action text, p_actor uuid, p_as text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_entry public.walk_in_queue_entries;
    v_booking public.bookings;
    v_now timestamptz := date_trunc('minute', now());
    v_len interval;
    v_fit timestamptz;
    v_from timestamptz;
    v_moved boolean := false;
    v_released boolean := false;
    v_conflict jsonb;
    v_event uuid;
    v_done text;
begin
    if p_entry_id is null or p_actor is null or p_action is null or p_as is null
        or p_action not in ('call', 'start', 'done', 'skip', 'remove', 'leave') or p_as not in ('reception', 'staff', 'client') then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
    end if;
    select * into v_entry from public.walk_in_queue_entries where id = p_entry_id;
    if not found then
        raise exception using errcode = 'P0002', message = 'WALK_IN_NOT_FOUND';
    end if;
    if p_as = 'client' then
        -- Another client's ticket and a missing one answer the same.
        if v_entry.client_id is distinct from p_actor or p_action <> 'leave' then
            raise exception using errcode = 'P0002', message = 'WALK_IN_NOT_FOUND';
        end if;
    else
        perform private.walk_in_assert_actor(v_entry.biz_id, v_entry.branch_id, v_entry.staff_id, p_actor, p_as);
        if p_action = 'leave' or (p_as = 'staff' and p_action = 'remove') then
            raise exception using errcode = '42501', message = 'WALK_IN_FORBIDDEN';
        end if;
    end if;
    perform 1 from public.staff where id = v_entry.staff_id for update;
    select * into v_entry from public.walk_in_queue_entries where id = p_entry_id for update;
    select * into v_booking from public.bookings where id = v_entry.booking_id for update;

    v_done := case p_action when 'call' then 'called' when 'start' then 'serving' when 'done' then 'done'
                            when 'skip' then 'skipped' when 'remove' then 'removed' else 'left' end;
    if v_entry.status = v_done then
        return jsonb_build_object('entry', private.walk_in_entry_view(v_entry.id, p_as = 'client'), 'changed', false,
            'moved', false, 'conflict', null, 'notify_event_id', null, 'released', false);
    end if;
    if not (case p_action
              when 'call' then v_entry.status = 'waiting'
              when 'start' then v_entry.status in ('waiting', 'called')
              when 'done' then v_entry.status in ('called', 'serving')
              when 'skip' then v_entry.status in ('waiting', 'called')
              when 'remove' then v_entry.status in ('waiting', 'called', 'serving')
              else v_entry.status in ('waiting', 'called') end)
       or (p_action in ('call', 'start') and v_booking.status <> 'confirmed') then
        raise exception using errcode = 'P0001', message = 'WALK_IN_INVALID_TRANSITION';
    end if;

    if p_action in ('call', 'start') then
        -- To now when [now, now + duration) is free; otherwise the booking keeps its time (4.3).
        if v_booking.start_at > v_now then
            v_len := v_booking.end_at - v_booking.start_at;
            v_fit := private.walk_in_earliest_fit(v_entry.staff_id, v_entry.branch_id, v_entry.queue_day, v_now,
                (extract(epoch from v_len) / 60)::integer, v_booking.id);
            if v_fit = v_now then
                update public.bookings set start_at = v_now, end_at = v_now + v_len where id = v_booking.id;
                v_moved := true;
            else
                select jsonb_build_object('booking_id', b.id, 'start_at', b.start_at, 'end_at', b.end_at, 'walk_in', b.source = 'walk_in',
                                          'client_name', coalesce(b.client_name, (select p.full_name from public.profiles p where p.id = b.client_id)))
                  into v_conflict
                  from public.bookings b
                 where b.staff_id = v_entry.staff_id and b.id <> v_booking.id
                   and (b.status in ('confirmed', 'paid') or (b.status = 'hold' and b.expires_at > now()))
                   and tstzrange(b.start_at, b.end_at, '[)') && tstzrange(v_now, v_now + v_len, '[)')
                 order by b.start_at limit 1;
            end if;
        end if;
        update public.walk_in_queue_entries
           set status = v_done,
               called_at = case when p_action = 'call' then now() else called_at end,
               call_count = call_count + case when p_action = 'call' then 1 else 0 end,
               serving_at = case when p_action = 'start' then now() else serving_at end
         where id = v_entry.id;
        if p_action = 'call' and v_entry.client_id is not null then
            v_event := private.walk_in_enqueue(v_booking.id, 'queue_called');
        end if;
    elsif p_action = 'done' then
        if v_booking.status = 'confirmed' and v_booking.start_at < v_now and v_booking.end_at > v_now then
            -- A visit that ended early frees the rest of its time.
            update public.bookings set end_at = v_now where id = v_booking.id;
        elsif v_booking.status = 'confirmed' and v_booking.start_at >= v_now then
            -- The visit took place before its booking (called while another booking held «now», 4.3): the
            -- booking goes to the time the visit took when that time is free, else it is cancelled, so no
            -- future time stays booked for a visit that is over.
            v_from := date_trunc('minute', coalesce(v_entry.serving_at, v_entry.called_at, now()));
            if v_from >= v_now then v_from := v_now - interval '1 minute'; end if;
            if not exists (select 1 from public.bookings b
                            where b.staff_id = v_entry.staff_id and b.id <> v_booking.id
                              and b.status in ('hold', 'confirmed', 'paid')
                              and tstzrange(b.start_at, b.end_at, '[)') && tstzrange(v_from, v_now, '[)')) then
                begin
                    update public.bookings set start_at = v_from, end_at = v_now where id = v_booking.id;
                    v_moved := true;
                exception when others then
                    v_moved := false;
                end;
            end if;
            if not v_moved then
                perform private.walk_in_close(v_entry.id, 'done', null);
                update public.bookings set status = 'cancelled' where id = v_booking.id and status = 'confirmed';
                v_released := true;
            end if;
        end if;
        perform private.walk_in_close(v_entry.id, 'done', null);
    else
        perform private.walk_in_close(v_entry.id, v_done,
            case p_action when 'skip' then 'no_show' when 'remove' then 'removed' else 'client_left' end);
    end if;
    perform private.walk_in_pull_forward(v_entry.staff_id, v_entry.queue_day);
    perform private.walk_in_notify_next(v_entry.staff_id, v_entry.queue_day);
    return jsonb_build_object('entry', private.walk_in_entry_view(v_entry.id, p_as = 'client'), 'changed', true,
        'moved', v_moved, 'conflict', v_conflict, 'notify_event_id', v_event, 'released', v_released);
end;
$$;

-- «Позвать следующего»: calls the first waiting ticket of the master today. The actor is checked against
-- the branch the master works in today (a transfer), not the home branch.
create or replace function public.walk_in_call_next(p_staff_id uuid, p_actor uuid, p_as text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_staff public.staff;
    v_day date;
    v_entry uuid;
begin
    if p_staff_id is null or p_actor is null or p_as not in ('reception', 'staff') then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
    end if;
    select * into v_staff from public.staff where id = p_staff_id;
    if not found then
        raise exception using errcode = 'P0002', message = 'WALK_IN_NOT_FOUND';
    end if;
    v_day := private.walk_in_business_day(v_staff.biz_id);
    perform private.walk_in_assert_actor(v_staff.biz_id, private.walk_in_staff_branch(p_staff_id, v_day), p_staff_id, p_actor, p_as);
    perform 1 from public.staff where id = p_staff_id for update;
    select e.id into v_entry
      from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id
     where e.staff_id = p_staff_id and e.queue_day = v_day and e.status = 'waiting'
     order by b.start_at, e.joined_at, e.id
     limit 1;
    if v_entry is null then
        raise exception using errcode = 'P0001', message = 'WALK_IN_QUEUE_EMPTY';
    end if;
    return public.walk_in_command(v_entry, 'call', p_actor, p_as);
end;
$$;

-- Ends the active tickets of the master: waiting and called -> expired (booking cancelled, «queue_closed»),
-- serving -> done. shift_closed: only tickets of a day whose shift is closed, and of past days.
create or replace function public.walk_in_close_staff_day(p_staff_id uuid, p_actor uuid, p_as text, p_reason text)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_staff public.staff;
    v_day date;
    r record;
    v_count integer := 0;
begin
    if p_staff_id is null or p_actor is null or p_as not in ('reception', 'staff') or p_reason not in ('shift_closed', 'day_ended') then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
    end if;
    select * into v_staff from public.staff where id = p_staff_id;
    if not found then
        raise exception using errcode = 'P0002', message = 'WALK_IN_NOT_FOUND';
    end if;
    v_day := private.walk_in_business_day(v_staff.biz_id);
    perform private.walk_in_assert_actor(v_staff.biz_id, private.walk_in_staff_branch(p_staff_id, v_day), p_staff_id, p_actor, p_as);
    perform 1 from public.staff where id = p_staff_id for update;
    for r in select e.id, e.status, e.booking_id from public.walk_in_queue_entries e
              where e.staff_id = p_staff_id and e.status in ('waiting', 'called', 'serving')
                and (p_reason = 'day_ended' or e.queue_day < v_day
                     or exists (select 1 from public.staff_shifts sh where sh.staff_id = e.staff_id
                                  and sh.shift_date = e.queue_day and sh.status = 'closed'))
              order by e.joined_at for update
    loop
        perform 1 from public.bookings where id = r.booking_id for update;
        perform private.walk_in_close(r.id, case when r.status = 'serving' then 'done' else 'expired' end, p_reason);
        v_count := v_count + 1;
    end loop;
    return v_count;
end;
$$;

-- The cron safety net (pg_cron every 5 minutes): tickets of a past business day (day_ended), of a master
-- whose shift of the ticket's day is closed (shift_closed) or who is no longer active (staff_inactive,
-- removed), and forgotten ones (stale): a waiting ticket two hours past its planned start when the master
-- has done nothing in the queue that day for two hours (a master running late keeps the queue); a called
-- one 30 minutes after its call timeout when the master has done nothing in the queue for 30 minutes. A
-- serving ticket ends as done. Then the rest of that master's queue is pulled forward and the first one
-- hears «Вы следующий». Masters locked by a command right now are skipped until the next run.
create or replace function public.walk_in_expire_due(p_limit integer default 200)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_staff uuid;
    v_biz uuid;
    v_day date;
    r record;
    v_count integer := 0;
    v_closed integer;
begin
    if p_limit is null or p_limit not between 1 and 1000 then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_LIMIT';
    end if;
    for v_staff in
        select distinct e.staff_id from public.walk_in_queue_entries e where e.status in ('waiting', 'called', 'serving')
    loop
        exit when v_count >= p_limit;
        perform 1 from public.staff where id = v_staff for update skip locked;
        continue when not found;
        v_closed := 0;
        for r in
            with activity as (
                select x.queue_day, max(greatest(x.joined_at, coalesce(x.called_at, x.joined_at),
                                                 coalesce(x.serving_at, x.joined_at), coalesce(x.closed_at, x.joined_at))) as last_at
                  from public.walk_in_queue_entries x
                 where x.staff_id = v_staff
                   and x.queue_day >= (select min(y.queue_day) from public.walk_in_queue_entries y
                                        where y.staff_id = v_staff and y.status in ('waiting', 'called', 'serving'))
                 group by x.queue_day
            )
            select e.id, e.status, e.booking_id,
                   case when st.is_active is not true then 'staff_inactive'
                        when e.queue_day < private.walk_in_business_day(e.biz_id) then 'day_ended'
                        when exists (select 1 from public.staff_shifts sh where sh.staff_id = e.staff_id and sh.shift_date = e.queue_day
                                       and sh.status = 'closed' and sh.closed_at >= e.joined_at) then 'shift_closed'
                        when e.status = 'waiting' and b.start_at < now() - interval '2 hours'
                             and a.last_at < now() - interval '2 hours' then 'stale'
                        when e.status = 'called'
                             and e.called_at < now() - make_interval(mins => z.walk_in_call_timeout_min + 30)
                             and a.last_at < now() - interval '30 minutes' then 'stale' end as reason
              from public.walk_in_queue_entries e
              join public.bookings b on b.id = e.booking_id
              join public.staff st on st.id = e.staff_id
              join public.businesses z on z.id = e.biz_id
              left join activity a on a.queue_day = e.queue_day
             where e.staff_id = v_staff and e.status in ('waiting', 'called', 'serving')
             order by e.joined_at
        loop
            continue when r.reason is null or v_count >= p_limit;
            perform 1 from public.walk_in_queue_entries where id = r.id for update;
            perform 1 from public.bookings where id = r.booking_id for update;
            perform private.walk_in_close(r.id,
                case when r.status = 'serving' then 'done' when r.reason = 'staff_inactive' then 'removed' else 'expired' end, r.reason);
            v_count := v_count + 1;
            v_closed := v_closed + 1;
        end loop;
        if v_closed > 0 then
            select s.biz_id into v_biz from public.staff s where s.id = v_staff;
            v_day := private.walk_in_business_day(v_biz);
            perform private.walk_in_pull_forward(v_staff, v_day);
            perform private.walk_in_notify_next(v_staff, v_day);
        end if;
    end loop;
    return v_count;
end;
$$;

revoke all on function private.walk_in_staff_branch(uuid, date),
    private.walk_in_request_hash(text, jsonb, uuid),
    private.walk_in_earliest_fit(uuid, uuid, date, timestamptz, integer, uuid),
    private.walk_in_client_refusal(uuid, uuid, date),
    private.walk_in_pull_forward(uuid, date)
    from public, anon, authenticated, service_role;
revoke all on function public.walk_in_preview(uuid, uuid, uuid, uuid[], uuid, text),
    public.walk_in_join(uuid, jsonb, uuid, text),
    public.walk_in_command(uuid, text, uuid, text),
    public.walk_in_call_next(uuid, uuid, text),
    public.walk_in_close_staff_day(uuid, uuid, text, text),
    public.walk_in_expire_due(integer)
    from public, anon, authenticated, service_role;
grant execute on function public.walk_in_preview(uuid, uuid, uuid, uuid[], uuid, text),
    public.walk_in_join(uuid, jsonb, uuid, text),
    public.walk_in_command(uuid, text, uuid, text),
    public.walk_in_call_next(uuid, uuid, text),
    public.walk_in_close_staff_day(uuid, uuid, text, text),
    public.walk_in_expire_due(integer)
    to service_role;

commit;

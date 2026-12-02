-- A master opens the day's shift only near the branch where they work that day (owner's idea, 2026-12-03).
--
-- businesses.shift_open_radius_m: the radius in metres around the branch (default 300; NULL switches the
-- check off; the owner changes it in the business settings). open_staff_shift_safe takes the phone's
-- position (p_lat, p_lon, p_accuracy_m) and, for a master opening a new shift themself, refuses:
--   SHIFT_LOCATION_REQUIRED          no position sent (the app and the site send it);
--   SHIFT_LOCATION_IMPRECISE         the position is worse than 1 km;
--   SHIFT_TOO_FAR:<distance>:<radius> farther than the radius, after up to 150 m of the reported accuracy.
-- Not checked: a branch without coordinates, managers opening a shift for a master, reopening (a manager
-- operation), closing. A faked phone position is not detected; this keeps honest people honest.
--
-- Direct client writes to staff_shifts are already refused (guard_direct_shift_finance_write,
-- SHIFT_COMMAND_REQUIRED), so the commands are the only way to open a shift.

alter table public.businesses add column shift_open_radius_m integer default 300
    check (shift_open_radius_m is null or shift_open_radius_m between 50 and 5000);

create function private.assert_shift_open_nearby(p_biz uuid, p_branch uuid, p_lat double precision, p_lon double precision, p_accuracy_m double precision)
returns void
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_radius integer;
    v_lat double precision;
    v_lon double precision;
    v_distance double precision;
begin
    select b.shift_open_radius_m into v_radius from public.businesses b where b.id = p_biz;
    if v_radius is null or p_branch is null then
        return;
    end if;
    select br.lat, br.lon into v_lat, v_lon from public.branches br where br.id = p_branch and br.biz_id = p_biz;
    if v_lat is null or v_lon is null then
        return;
    end if;
    if p_lat is null or p_lon is null or p_lat not between -90 and 90 or p_lon not between -180 and 180 then
        raise exception using errcode = 'P0001', message = 'SHIFT_LOCATION_REQUIRED';
    end if;
    if p_accuracy_m is not null and (p_accuracy_m < 0 or p_accuracy_m > 1000) then
        raise exception using errcode = 'P0001', message = 'SHIFT_LOCATION_IMPRECISE';
    end if;
    -- Haversine distance in metres.
    v_distance := 2 * 6371000 * asin(sqrt(
        power(sin(radians(p_lat - v_lat) / 2), 2)
        + cos(radians(v_lat)) * cos(radians(p_lat)) * power(sin(radians(p_lon - v_lon) / 2), 2)));
    if v_distance - least(coalesce(p_accuracy_m, 0), 150) > v_radius then
        raise exception using errcode = 'P0001', message = format('SHIFT_TOO_FAR:%s:%s', round(v_distance)::integer, v_radius);
    end if;
end;
$$;

revoke all on function private.assert_shift_open_nearby(uuid, uuid, double precision, double precision, double precision) from public, anon, authenticated;

drop function public.open_staff_shift_safe(uuid, uuid, uuid, date, timestamp with time zone, timestamp with time zone, integer);

CREATE OR REPLACE FUNCTION public.open_staff_shift_safe(p_staff_id uuid, p_biz_id uuid, p_branch_id uuid, p_shift_date date, p_opened_at timestamp with time zone, p_expected_start timestamp with time zone DEFAULT NULL::timestamp with time zone, p_late_minutes integer DEFAULT 0, p_lat double precision DEFAULT NULL::double precision, p_lon double precision DEFAULT NULL::double precision, p_accuracy_m double precision DEFAULT NULL::double precision)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_existing public.staff_shifts%rowtype; v_today date; v_tz text;
begin
    perform public.assert_finance_access(p_biz_id,p_staff_id);
    perform 1 from public.staff where id=p_staff_id and biz_id=p_biz_id for update;
    if not found then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    v_tz:=public.finance_business_timezone(p_biz_id);
    v_today:=(statement_timestamp() at time zone v_tz)::date;
    p_shift_date:=coalesce(p_shift_date,v_today);
    if p_shift_date>v_today then raise exception using errcode='40001',message='SHIFT_FUTURE_DATE'; end if;
    if p_branch_id is not null and not exists(select 1 from public.branches where id=p_branch_id and biz_id=p_biz_id) then
        raise exception using errcode='42501',message='FINANCE_FORBIDDEN';
    end if;
    select * into v_existing from public.staff_shifts where staff_id=p_staff_id and shift_date=p_shift_date for update;
    if found then
        if v_existing.biz_id is distinct from p_biz_id then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
        if v_existing.status='open' then return jsonb_build_object('ok',true,'action','already_open','shift',to_jsonb(v_existing)); end if;
        -- Reopen is a manager operation. A past day keeps its original attendance interval: the
        -- next close is capped at the earlier close time (R25-03).
        if auth.role()<>'service_role' and not public.finance_can_manage_business(auth.uid(),p_biz_id) then
            raise exception using errcode='42501',message='FINANCE_FORBIDDEN';
        end if;
        update public.staff_shifts set status='open',
            reopen_close_cap=case when p_shift_date<v_today
                then coalesce(least(v_existing.closed_at,v_existing.reopen_close_cap),v_existing.closed_at,v_existing.reopen_close_cap)
                else null end,
            closed_at=null,
            reopened_at=statement_timestamp()
            where id=v_existing.id returning * into v_existing;
        perform public.update_shift_aggregates(p_staff_id,p_biz_id,p_shift_date,0,0,0,0,0,0);
        return jsonb_build_object('ok',true,'action','reopened','shift',to_jsonb(v_existing));
    end if;
    if p_shift_date<>v_today then raise exception using errcode='40001',message='SHIFT_DATE_REQUIRES_EXISTING_SHIFT'; end if;
    -- The caller supplies schedule/late data, but cannot invent a historical opening time.
    if p_opened_at is null or (p_opened_at at time zone v_tz)::date<>v_today then
        raise exception using errcode='40001',message='SHIFT_OPEN_TIME_MISMATCH';
    end if;
    -- 20261208090000: a master opens the day's shift only near the branch (the business's radius);
    -- managers opening it for a master and the server's own calls are not located.
    if auth.role()<>'service_role' and not public.finance_can_manage_business(auth.uid(),p_biz_id) then
        perform private.assert_shift_open_nearby(p_biz_id,p_branch_id,p_lat,p_lon,p_accuracy_m);
    end if;
    insert into public.staff_shifts(staff_id,biz_id,branch_id,shift_date,status,opened_at,expected_start,late_minutes)
        values(p_staff_id,p_biz_id,p_branch_id,p_shift_date,'open',statement_timestamp(),p_expected_start,p_late_minutes)
        returning * into v_existing;
    return jsonb_build_object('ok',true,'action','created','shift',to_jsonb(v_existing));
end;
$function$
;

revoke all on function public.open_staff_shift_safe(uuid, uuid, uuid, date, timestamp with time zone, timestamp with time zone, integer, double precision, double precision, double precision) from public, anon;
grant execute on function public.open_staff_shift_safe(uuid, uuid, uuid, date, timestamp with time zone, timestamp with time zone, integer, double precision, double precision, double precision) to authenticated, service_role;

-- A booking never lands on a master's absence day (staff day-off, package P1a).
--
-- Online booking, guest booking, client reschedule and the walk-in queue read the day through
-- schedule_contains_booking / schedule_effective_day, which return no hours on an absence. The
-- business-side commands (create_internal_booking, create_internal_complex_booking) and direct
-- updates of start_at/end_at/staff_id check the schedule only for masters with schedule versions, and
-- check_explicit_schedule_booking (the BEFORE INSERT OR UPDATE trigger on bookings) did the same, so
-- for a master without versions a business booking could be placed on a staff_time_off day.
--
-- The trigger now refuses, for every master and after its staff-row lock, an active booking
-- (hold, confirmed, paid: the statuses this trigger already treats as active) whose time overlaps a
-- non-cancelled absence, on INSERT, when start_at, end_at or staff_id change, or when a cancelled or
-- no-show booking becomes active again (hold -> confirmed -> paid is not re-checked). The absence days are
-- read in the business time zone (NULL or empty tz = Asia/Bishkek), the same window
-- guard_staff_absence_booking uses in the other direction. The error is the already mapped
-- SCHEDULE_OUTSIDE_WORKING_HOURS (web: 400 validation). Edits of other fields of a booking that is
-- already on such a day are not blocked. Rest of the function unchanged.
--
-- Rollback: re-run the prod-baseline definition of public.check_explicit_schedule_booking()
-- (20261009110000_prod_baseline.sql); owner, grants and the trigger stay as they are.

CREATE OR REPLACE FUNCTION public.check_explicit_schedule_booking() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare business_tz text;
begin
    perform 1 from public.staff where id=new.staff_id for update;
    if new.status::text in ('hold','confirmed','paid')
        and (TG_OP='INSERT' or new.start_at is distinct from old.start_at or new.end_at is distinct from old.end_at
             or new.staff_id is distinct from old.staff_id
             or old.status::text not in ('hold','confirmed','paid'))
    then
        business_tz:=coalesce((select nullif(btrim(b.tz),'') from public.businesses b where b.id=new.biz_id),'Asia/Bishkek');
        if exists(select 1 from public.staff_time_off t where t.staff_id=new.staff_id and t.cancelled_at is null
            and new.start_at<((t.date_to+1)::timestamp at time zone business_tz)
            and new.end_at>(t.date_from::timestamp at time zone business_tz))
            then raise exception 'SCHEDULE_OUTSIDE_WORKING_HOURS'; end if;
    end if;
    if new.status::text in ('hold','confirmed','paid')
        and exists(select 1 from public.staff_schedule_versions where staff_id=new.staff_id)
        and (TG_OP='INSERT' or new.start_at is distinct from old.start_at or new.end_at is distinct from old.end_at
             or new.staff_id is distinct from old.staff_id or new.branch_id is distinct from old.branch_id
             or (new.status::text in ('confirmed','paid') and old.status::text not in ('confirmed','paid')))
    then
        if not public.schedule_contains_booking(new.staff_id,new.branch_id,new.start_at,new.end_at)
            then raise exception 'SCHEDULE_OUTSIDE_WORKING_HOURS'; end if;
        if exists(select 1 from public.bookings b where b.staff_id=new.staff_id and b.id is distinct from new.id
            and (b.status::text in ('confirmed','paid') or (b.status::text='hold' and b.expires_at>now()))
            and tstzrange(b.start_at,b.end_at,'[)') && tstzrange(new.start_at,new.end_at,'[)'))
            then raise exception 'SCHEDULE_SLOT_TAKEN'; end if;
    end if;
    return new;
end;
$$;

ALTER FUNCTION public.check_explicit_schedule_booking() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.check_explicit_schedule_booking() FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public.check_explicit_schedule_booking() TO service_role;

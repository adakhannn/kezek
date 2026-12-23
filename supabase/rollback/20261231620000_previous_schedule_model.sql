-- Rollback of 20261231620000_drop_old_schedule_model.sql: the type, the two old schedule tables (empty) and the functions
-- exactly as they were before it. Generated on 23 December 2026 from a local database built from every migration up to
-- 20261231610000 (tables by pg_dump, functions from supabase/generated/function-definitions.sql of that chain). Not a
-- migration: run it by hand, in one transaction, only to undo that file, put the rows back from the backup made before it, then
-- supabase migration repair --status reverted 20261231620000. The site needs its release before the removal as well.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '60s';

create type public.schedule_rule_kind as enum ('weekly', 'date', 'range');

CREATE OR REPLACE FUNCTION public.guard_legacy_staff_schedule_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare target uuid;
begin
    target := case when TG_OP='DELETE' then old.staff_id else new.staff_id end;
    perform 1 from public.staff where id=target for update;
    if exists(select 1 from public.staff_schedule_versions where staff_id=target)
        or (TG_OP='UPDATE' and exists(select 1 from public.staff_schedule_versions where staff_id=old.staff_id))
        then raise exception 'SCHEDULE_USE_PUBLICATION_EDITOR'; end if;
    if TG_OP='DELETE' then return old; end if;
    return new;
end;
$function$
;

CREATE TABLE public.staff_schedule_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    biz_id uuid NOT NULL,
    staff_id uuid NOT NULL,
    kind public.schedule_rule_kind NOT NULL,
    day_of_week smallint,
    date_on date,
    date_from date,
    date_to date,
    branch_id uuid NOT NULL,
    tz text DEFAULT 'Asia/Bishkek'::text NOT NULL,
    intervals jsonb DEFAULT '[]'::jsonb NOT NULL,
    breaks jsonb DEFAULT '[]'::jsonb NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    priority integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    CONSTRAINT staff_schedule_rules_check CHECK ((((kind = 'weekly'::public.schedule_rule_kind) AND (day_of_week IS NOT NULL) AND (date_on IS NULL) AND (date_from IS NULL) AND (date_to IS NULL)) OR ((kind = 'date'::public.schedule_rule_kind) AND (date_on IS NOT NULL) AND (day_of_week IS NULL) AND (date_from IS NULL) AND (date_to IS NULL)) OR ((kind = 'range'::public.schedule_rule_kind) AND (date_from IS NOT NULL) AND (date_to IS NOT NULL) AND (date_from <= date_to) AND (day_of_week IS NULL) AND (date_on IS NULL)))),
    CONSTRAINT staff_schedule_rules_day_of_week_check CHECK (((day_of_week >= 0) AND (day_of_week <= 6))),
    CONSTRAINT staff_schedule_rules_tz_check CHECK (private.is_valid_time_zone(tz))
);
ALTER TABLE public.staff_schedule_rules OWNER TO postgres;
CREATE TABLE public.working_hours (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    biz_id uuid NOT NULL,
    staff_id uuid NOT NULL,
    day_of_week smallint NOT NULL,
    intervals jsonb DEFAULT '[]'::jsonb NOT NULL,
    breaks jsonb DEFAULT '[]'::jsonb NOT NULL,
    exceptions jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT working_hours_day_of_week_check CHECK (((day_of_week >= 0) AND (day_of_week <= 6)))
);
ALTER TABLE public.working_hours OWNER TO postgres;
ALTER TABLE ONLY public.staff_schedule_rules
    ADD CONSTRAINT staff_schedule_rules_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.working_hours
    ADD CONSTRAINT working_hours_pkey PRIMARY KEY (id);
CREATE INDEX staff_schedule_rules_biz_staff_active_idx ON public.staff_schedule_rules USING btree (biz_id, staff_id, is_active);
CREATE INDEX staff_schedule_rules_biz_staff_kind_active_date_idx ON public.staff_schedule_rules USING btree (biz_id, staff_id, kind, is_active, date_on) WHERE (is_active = true);
COMMENT ON INDEX public.staff_schedule_rules_biz_staff_kind_active_date_idx IS 'Ускоряет запросы правил расписания по бизнесу, сотруднику, типу и дате';
CREATE INDEX staff_schedule_rules_biz_staff_kind_date_range_idx ON public.staff_schedule_rules USING btree (biz_id, staff_id, kind, date_on) WHERE ((is_active = true) AND (kind = 'date'::public.schedule_rule_kind));
COMMENT ON INDEX public.staff_schedule_rules_biz_staff_kind_date_range_idx IS 'Ускоряет запросы правил расписания по бизнесу, сотруднику и диапазону дат';
CREATE UNIQUE INDEX staff_schedule_rules_one_active_date ON public.staff_schedule_rules USING btree (staff_id, date_on) WHERE ((kind = 'date'::public.schedule_rule_kind) AND is_active);
CREATE INDEX staff_schedule_rules_staff_day_idx ON public.staff_schedule_rules USING btree (staff_id, kind, day_of_week, date_on, date_from, date_to) WHERE is_active;
CREATE TRIGGER guard_legacy_staff_schedule_write BEFORE INSERT OR DELETE OR UPDATE ON public.staff_schedule_rules FOR EACH ROW EXECUTE FUNCTION public.guard_legacy_staff_schedule_write();
CREATE TRIGGER guard_legacy_working_hours_write BEFORE INSERT OR DELETE OR UPDATE ON public.working_hours FOR EACH ROW EXECUTE FUNCTION public.guard_legacy_staff_schedule_write();
CREATE TRIGGER tenant_reference_guard BEFORE INSERT OR UPDATE ON public.staff_schedule_rules FOR EACH ROW EXECUTE FUNCTION private.tenant_reference_guard('staff_id:staff', 'branch_id:branches');
CREATE TRIGGER tenant_reference_guard BEFORE INSERT OR UPDATE ON public.working_hours FOR EACH ROW EXECUTE FUNCTION private.tenant_reference_guard('staff_id:staff');
ALTER TABLE ONLY public.staff_schedule_rules
    ADD CONSTRAINT staff_schedule_rules_biz_id_fkey FOREIGN KEY (biz_id) REFERENCES public.businesses(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.staff_schedule_rules
    ADD CONSTRAINT staff_schedule_rules_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.branches(id) ON DELETE RESTRICT;
ALTER TABLE ONLY public.staff_schedule_rules
    ADD CONSTRAINT staff_schedule_rules_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.working_hours
    ADD CONSTRAINT working_hours_biz_id_fkey FOREIGN KEY (biz_id) REFERENCES public.businesses(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.working_hours
    ADD CONSTRAINT working_hours_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff(id) ON DELETE CASCADE;
CREATE POLICY "Business managers can manage staff_schedule_rules" ON public.staff_schedule_rules TO authenticated USING (((biz_id IN ( SELECT ur.biz_id
   FROM (public.user_roles ur
     JOIN public.roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT public.is_super_admin() AS is_super_admin))) WITH CHECK (((biz_id IN ( SELECT ur.biz_id
   FROM (public.user_roles ur
     JOIN public.roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = 'owner'::text)))) OR ( SELECT public.is_super_admin() AS is_super_admin)));
CREATE POLICY "Staff can view own schedule_rules" ON public.staff_schedule_rules FOR SELECT TO authenticated USING ((staff_id IN ( SELECT s.id
   FROM public.staff s
  WHERE (s.user_id = ( SELECT auth.uid() AS uid)))));
CREATE POLICY kezek_lifecycle_access ON public.staff_schedule_rules AS RESTRICTIVE TO authenticated USING (( SELECT public.user_lifecycle_access_allowed() AS user_lifecycle_access_allowed)) WITH CHECK (( SELECT public.user_lifecycle_access_allowed() AS user_lifecycle_access_allowed));
CREATE POLICY kezek_lifecycle_access ON public.working_hours AS RESTRICTIVE TO authenticated USING (( SELECT public.user_lifecycle_access_allowed() AS user_lifecycle_access_allowed)) WITH CHECK (( SELECT public.user_lifecycle_access_allowed() AS user_lifecycle_access_allowed));
CREATE POLICY "manage working_hours by role" ON public.working_hours TO authenticated USING ((public.has_role('owner'::text, biz_id) OR public.has_role('super_admin'::text, NULL::uuid))) WITH CHECK ((public.has_role('owner'::text, biz_id) OR public.has_role('super_admin'::text, NULL::uuid)));
CREATE POLICY "read working hours of approved business" ON public.working_hours FOR SELECT USING (((EXISTS ( SELECT 1
   FROM public.businesses b
  WHERE ((b.id = working_hours.biz_id) AND (b.is_approved = true)))) OR (EXISTS ( SELECT 1
   FROM public.user_roles ur
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (ur.biz_id = working_hours.biz_id))))));
ALTER TABLE public.staff_schedule_rules ENABLE ROW LEVEL SECURITY;
CREATE POLICY super_all ON public.working_hours USING (( SELECT public.is_super_admin() AS is_super_admin)) WITH CHECK (( SELECT public.is_super_admin() AS is_super_admin));
ALTER TABLE public.working_hours ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.staff_schedule_rules TO anon;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.staff_schedule_rules TO authenticated;
GRANT ALL ON TABLE public.staff_schedule_rules TO service_role;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.working_hours TO anon;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.working_hours TO authenticated;
GRANT ALL ON TABLE public.working_hours TO service_role;

CREATE OR REPLACE FUNCTION public.resolve_staff_day_legacy(p_staff_id uuid, p_date date)
 RETURNS TABLE(branch_id uuid, tz text, intervals jsonb, breaks jsonb)
 LANGUAGE plpgsql
AS $function$
                                          declare v_row record; v_sched_found boolean:=false; v_biz uuid; v_branch uuid; v_tz text; v_intervals jsonb:='[]'::jsonb; v_breaks jsonb:='[]'::jsonb; dow int:=extract(dow from p_date);
                                          begin
                                           if exists(select 1 from public.staff_time_off t where t.staff_id=p_staff_id and t.cancelled_at is null and p_date between t.date_from and t.date_to) then return; end if;
                                            select st.biz_id,b.tz into v_biz,v_tz from public.staff st join public.businesses b on b.id=st.biz_id where st.id=p_staff_id;
                                             if v_biz is null then return; end if;
                                              for v_row in select * from public.staff_schedule_rules r where r.staff_id=p_staff_id and r.is_active and ((r.kind='date' and r.date_on=p_date) or (r.kind='range' and p_date between r.date_from and r.date_to) or (r.kind='weekly' and r.day_of_week=dow)) order by case r.kind when 'date' then 3 when 'range' then 2 else 1 end desc,r.priority desc,r.created_at desc loop
                                                 branch_id:=v_row.branch_id; tz:=coalesce(v_row.tz,v_tz,'Asia/Bishkek'); intervals:=coalesce(v_row.intervals,'[]'::jsonb); breaks:=coalesce(v_row.breaks,'[]'::jsonb); v_sched_found:=true; return next; return;
                                                  end loop;
                                                   if not v_sched_found then
                                                      select st.branch_id into v_branch from public.staff st where st.id=p_staff_id;
                                                         if v_branch is null then return; end if;
                                                            select wh.intervals,wh.breaks into v_intervals,v_breaks from public.working_hours wh where wh.staff_id=p_staff_id and wh.day_of_week=dow and wh.biz_id=v_biz limit 1;
                                                               if v_intervals is null then return; end if;
                                                                  branch_id:=v_branch; tz:=coalesce(v_tz,'Asia/Bishkek'); intervals:=v_intervals; breaks:=coalesce(v_breaks,'[]'::jsonb); return next; return;
                                                                   end if;
                                                                    return;
                                                                    end
                                                                    $function$
;

CREATE OR REPLACE FUNCTION public.get_free_slots_service_day(p_biz_id uuid, p_service_id uuid, p_day date, p_per_staff integer DEFAULT 3, p_step_min integer DEFAULT 15, p_tz text DEFAULT 'Asia/Bishkek'::text)
 RETURNS TABLE(staff_id uuid, start_at timestamp with time zone, end_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
with svc as (
  select duration_min from services
  where id = p_service_id and biz_id = p_biz_id and active = true
),
masters as (
  select st.id as staff_id
  from service_staff ss
  join staff st on st.id = ss.staff_id and st.biz_id = p_biz_id and st.is_active = true
  where ss.service_id = p_service_id
),
hours as (
  select
    wh.staff_id,
    -- границы окна локально
    make_timestamptz(extract(year from p_day)::int,
                     extract(month from p_day)::int,
                     extract(day from p_day)::int,
                     split_part(i->>'start',':',1)::int,
                     split_part(i->>'start',':',2)::int,
                     0, p_tz) at time zone p_tz as start_local,
    make_timestamptz(extract(year from p_day)::int,
                     extract(month from p_day)::int,
                     extract(day from p_day)::int,
                     split_part(i->>'end',':',1)::int,
                     split_part(i->>'end',':',2)::int,
                     0, p_tz) at time zone p_tz as end_local
  from working_hours wh
  join masters m on m.staff_id = wh.staff_id
  cross join lateral jsonb_array_elements(wh.intervals) as i
  where wh.biz_id = p_biz_id
    and wh.day_of_week = extract(isodow from p_day)::int % 7
),
grid as (
  select
    h.staff_id,
    (gs.slot at time zone p_tz) at time zone 'UTC' as start_at, -- делаем timestamptz корректно
    (gs.slot + (svc.duration_min || ' minutes')::interval) at time zone 'UTC' as end_at
  from hours h
  cross join svc
  cross join lateral generate_series(
    h.start_local,
    h.end_local - (svc.duration_min || ' minutes')::interval,
    (p_step_min || ' minutes')::interval
  ) as gs(slot)
),
free as (
  select g.*
  from grid g
  where not exists (
    select 1 from bookings b
    where b.biz_id = p_biz_id
      and b.staff_id = g.staff_id
      and b.status in ('hold','confirmed','paid')
      and tstzrange(b.start_at, b.end_at, '[)') && tstzrange(g.start_at, g.end_at, '[)')
  )
)
select staff_id, start_at, end_at
from (
  select f.*,
         row_number() over (partition by staff_id order by start_at asc) as rn
  from free f
) t
where rn <= p_per_staff
order by staff_id, start_at;
$function$
;

CREATE OR REPLACE FUNCTION private.schedule_planned_days(p_staff uuid[], p_from date, p_to date, p_ignore_absence boolean DEFAULT false)
 RETURNS TABLE(staff_id uuid, day date, planned jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
 SET jit TO 'off'
AS $function$
    with sd as (
        select s.id as sid, s.biz_id, s.branch_id as home, b.tz as raw_tz, coalesce(b.tz, 'Asia/Bishkek') as tz, g.g::date as d
        from public.staff s
        join public.businesses b on b.id = s.biz_id
        cross join generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g(g)
        where s.id = any(p_staff)
    ), resolved as (
        select sd.sid, sd.d, sd.biz_id,
               jsonb_build_object('date', sd.d, 'branch_id', sd.home, 'tz', sd.tz, 'source', 'unconfigured',
                                  'intervals', '[]'::jsonb, 'breaks', '[]'::jsonb) as base,
               dv.found as dv_found, dv.days -> 'day' as dv_day, dv.branch_id as dv_branch,
               coalesce(dv.found and coalesce(dv.days -> 'day' ->> 'use_regular', 'false') = 'true', false) as regular_day,
               wv.found as wv_found, wv.branch_id as wv_branch,
               -- 20261231350100: a shift cycle counts its days 1..N from effective_from, as schedule_planned_day.
               wv.days -> (case when wv.cycle_length is null then extract(isodow from sd.d)::int
                                else (sd.d - wv.effective_from) % wv.cycle_length + 1 end)::text as wv_day,
               exists (select 1 from public.staff_schedule_rules r where r.staff_id = sd.sid and r.is_active
                       and ((r.kind = 'date' and r.date_on = sd.d) or (r.kind = 'range' and sd.d between r.date_from and r.date_to))) as dr_rule,
               lg.legacy,
               case when lg.legacy is not null
                         and not exists (select 1 from public.staff_schedule_rules r where r.staff_id = sd.sid and r.is_active
                                         and r.kind = 'weekly' and r.day_of_week = extract(dow from sd.d)::int)
                         and exists (select 1 from public.staff_home_branch_changes c where c.staff_id = sd.sid)
                    then lg.legacy || jsonb_build_object('branch_id', coalesce(
                        (select c.to_branch_id from public.staff_home_branch_changes c
                          where c.staff_id = sd.sid and c.effective_on <= sd.d order by c.effective_on desc, c.id desc limit 1),
                        (select c.from_branch_id from public.staff_home_branch_changes c
                          where c.staff_id = sd.sid order by c.effective_on, c.id limit 1)))
                    else lg.legacy end as legacy_home
        from sd
        left join lateral (
            select true as found, v.days, v.branch_id from public.staff_schedule_versions v
            where v.staff_id = sd.sid and v.kind = 'day' and v.effective_from = sd.d
            order by v.revision desc limit 1
        ) dv on true
        left join lateral (
            select true as found, v.days, v.branch_id, v.effective_from, v.cycle_length from public.staff_schedule_versions v
            where v.staff_id = sd.sid and v.kind = 'week' and v.effective_from <= sd.d
            -- 20261231340000: the last saved of the weeks that have started, as schedule_planned_day.
            order by v.revision desc limit 1
        ) wv on true
        -- resolve_staff_day_legacy(staff, day) as jsonb {branch_id, tz, intervals, breaks}, null when it returns no row.
        left join lateral (
            select case
                when not p_ignore_absence and exists (select 1 from public.staff_time_off t where t.staff_id = sd.sid
                        and t.cancelled_at is null and sd.d between t.date_from and t.date_to) then null
                when ru.found then jsonb_build_object('branch_id', ru.branch_id, 'tz', coalesce(ru.tz, sd.raw_tz, 'Asia/Bishkek'),
                        'intervals', coalesce(ru.intervals, '[]'::jsonb), 'breaks', coalesce(ru.breaks, '[]'::jsonb))
                when sd.home is not null and wh.intervals is not null then jsonb_build_object('branch_id', sd.home,
                        'tz', coalesce(sd.raw_tz, 'Asia/Bishkek'), 'intervals', wh.intervals, 'breaks', coalesce(wh.breaks, '[]'::jsonb))
                end as legacy
            from (select 1) one
            left join lateral (
                select true as found, r.branch_id, r.tz, r.intervals, r.breaks from public.staff_schedule_rules r
                where r.staff_id = sd.sid and r.is_active
                  and ((r.kind = 'date' and r.date_on = sd.d) or (r.kind = 'range' and sd.d between r.date_from and r.date_to)
                       or (r.kind = 'weekly' and r.day_of_week = extract(dow from sd.d)::int))
                order by case r.kind when 'date' then 3 when 'range' then 2 else 1 end desc, r.priority desc, r.created_at desc
                limit 1
            ) ru on true
            left join lateral (
                select w.intervals, w.breaks from public.working_hours w
                where w.staff_id = sd.sid and w.day_of_week = extract(dow from sd.d)::int and w.biz_id = sd.biz_id limit 1
            ) wh on true
        ) lg on true
    ), picked as (
        -- schedule_planned_day's branches in order; bind = the result goes through schedule_bound_to_branch.
        select r.sid, r.d, r.biz_id,
               case when r.dv_found and not r.regular_day then r.base || r.dv_day || jsonb_build_object('branch_id', r.dv_branch, 'source', 'day')
                    when not r.regular_day and r.dr_rule and r.legacy is not null then r.base || r.legacy || '{"source":"legacy"}'::jsonb
                    when r.wv_found then r.base || r.wv_day || jsonb_build_object('branch_id', r.wv_branch, 'source', 'week')
                    when r.legacy is not null then r.base || r.legacy_home || '{"source":"legacy"}'::jsonb
                    else r.base end as v,
               coalesce(r.dv_found and not r.regular_day, false)
                   or (not (not r.regular_day and r.dr_rule and r.legacy is not null) and coalesce(r.wv_found, false)) as bind
        from resolved r
    )
    -- schedule_bound_to_branch inline: the master's intervals cut to the branch's open hours, both breaks.
    select p.sid, p.d,
           case when not p.bind then p.v
                when h.found is null then p.v || jsonb_build_object('intervals', '[]'::jsonb, 'breaks', '[]'::jsonb)
                else p.v || jsonb_build_object('intervals', h.effective,
                                               'breaks', coalesce(p.v -> 'breaks', '[]'::jsonb) || coalesce(h.breaks, '[]'::jsonb)) end
    from picked p
    left join lateral (
        select true as found, wh.breaks,
               (select coalesce(jsonb_agg(jsonb_build_object('start', x.a, 'end', x.z) order by x.a), '[]'::jsonb)
                from (select greatest(s ->> 'start', o ->> 'start') as a, least(s ->> 'end', o ->> 'end') as z
                      from jsonb_array_elements(p.v -> 'intervals') s cross join jsonb_array_elements(wh.intervals) o
                      where greatest(s ->> 'start', o ->> 'start') < least(s ->> 'end', o ->> 'end')) x) as effective
        from public.branch_working_hours wh
        join public.branches b on b.id = wh.branch_id and b.is_active
        where p.bind and wh.biz_id = p.biz_id and wh.branch_id = (p.v ->> 'branch_id')::uuid
          and wh.day_of_week = extract(dow from p.d)::int
        limit 1
    ) h on true
$function$
;

-- Grants as they were: only the owner for the private function, the service role too for the three others.
revoke all on function private.schedule_planned_days(uuid[], date, date, boolean) from public, anon, authenticated, service_role;
revoke all on function public.resolve_staff_day_legacy(uuid, date), public.guard_legacy_staff_schedule_write(),
    public.get_free_slots_service_day(uuid, uuid, date, integer, integer, text) from public, anon, authenticated;
grant execute on function public.resolve_staff_day_legacy(uuid, date), public.guard_legacy_staff_schedule_write(),
    public.get_free_slots_service_day(uuid, uuid, date, integer, integer, text) to service_role;

CREATE OR REPLACE FUNCTION public.schedule_planned_day(p_staff uuid, p_day date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare st record; v record; legacy record; regular_day boolean := false; result jsonb;
begin
    select s.*, coalesce(b.tz,'Asia/Bishkek') as business_tz into st
        from public.staff s join public.businesses b on b.id=s.biz_id where s.id=p_staff;
    if not found then raise exception 'SCHEDULE_NOT_FOUND'; end if;
    result:=jsonb_build_object('date',p_day,'branch_id',st.branch_id,'tz',st.business_tz,'source','unconfigured','intervals','[]'::jsonb,'breaks','[]'::jsonb);
    select * into v from public.staff_schedule_versions where staff_id=p_staff and kind='day' and effective_from=p_day order by revision desc limit 1;
    regular_day:=found and coalesce(v.days->'day'->>'use_regular','false')='true';
    if found and not regular_day then
        return public.schedule_bound_to_branch(result||(v.days->'day')||jsonb_build_object('branch_id',v.branch_id,'source','day'),st.biz_id,p_day);
    end if;
    if not regular_day and exists(select 1 from public.staff_schedule_rules r where r.staff_id=p_staff and r.is_active
        and ((r.kind='date' and r.date_on=p_day) or (r.kind='range' and p_day between r.date_from and r.date_to))) then
        select * into legacy from public.resolve_staff_day_legacy(p_staff,p_day);
        if found then return result||to_jsonb(legacy)||jsonb_build_object('source','legacy'); end if;
    end if;
    -- 20261231340000: of the weeks that have started, the last saved (highest revision) wins, not the latest start.
    select * into v from public.staff_schedule_versions where staff_id=p_staff and kind='week' and effective_from<=p_day order by revision desc limit 1;
    if found then
        -- 20261231350100: a shift cycle (cycle_length N) counts its days 1..N from effective_from, a week by ISO weekday.
        return public.schedule_bound_to_branch(result||(v.days->(case when v.cycle_length is null then extract(isodow from p_day)::int
            else (p_day-v.effective_from)%v.cycle_length+1 end)::text)||jsonb_build_object('branch_id',v.branch_id,'source','week'),st.biz_id,p_day);
    end if;
    select * into legacy from public.resolve_staff_day_legacy(p_staff,p_day);
    if found then
        if not exists(select 1 from public.staff_schedule_rules r where r.staff_id=p_staff and r.is_active and r.kind='weekly' and r.day_of_week=extract(dow from p_day)::int)
            and exists(select 1 from public.staff_home_branch_changes c where c.staff_id=p_staff) then
            legacy.branch_id:=coalesce(
                (select c.to_branch_id from public.staff_home_branch_changes c where c.staff_id=p_staff and c.effective_on<=p_day order by c.effective_on desc,c.id desc limit 1),
                (select c.from_branch_id from public.staff_home_branch_changes c where c.staff_id=p_staff order by c.effective_on,c.id limit 1));
        end if;
        return result||to_jsonb(legacy)||jsonb_build_object('source','legacy');
    end if;
    return result;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.read_staff_schedule_draft(p_staff uuid, p_biz uuid, p_day date, p_kind text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare st record; v record; result jsonb; days jsonb; branch uuid; source text := 'unconfigured'; v_cycle smallint; v_start date;
begin
    select * into st from public.staff where id=p_staff and biz_id=p_biz and is_active;
    if not found then raise exception 'SCHEDULE_NOT_FOUND'; end if;
    if p_day is null or p_kind is null or p_kind not in ('week','day') then raise exception 'SCHEDULE_INVALID'; end if;
    branch := st.branch_id;
    if p_kind='day' then
        result := public.schedule_effective_day(p_staff,p_day);
        -- 20261231310000: the form edits the plan, which a closed branch does not change; its empty day must not be saved as the plan.
        if result ? 'branch_closed' then result := public.schedule_planned_day(p_staff,p_day); end if;
        branch := (result->>'branch_id')::uuid;
        days := jsonb_build_object('day',jsonb_build_object('intervals',result->'intervals','breaks',result->'breaks'));
        source := result->>'source';
    else
        -- 20261231340000: the week in force on p_day is the last saved of those that have started.
        select * into v from public.staff_schedule_versions where staff_id=p_staff and kind='week'
            and effective_from<=p_day order by revision desc limit 1;
        -- 20261231350100: a shift cycle comes with its length and its day 1 (the form keeps the cycle's phase).
        if found then days:=v.days; branch:=v.branch_id; source:='week'; v_cycle:=v.cycle_length; v_start:=v.effective_from;
        else
            select jsonb_object_agg(k::text,jsonb_build_object('intervals',coalesce(w.intervals,'[]'::jsonb),
                'breaks',coalesce(w.breaks,'[]'::jsonb))) into days
                from generate_series(1,7) k left join public.working_hours w
                on w.staff_id=p_staff and w.biz_id=p_biz and w.day_of_week=k%7;
            if exists(select 1 from public.working_hours where staff_id=p_staff and biz_id=p_biz) then source:='legacy'; end if;
        end if;
    end if;
    return jsonb_build_object('days',days,'branchId',branch,'source',source,
        'revision',(select coalesce(max(revision),0) from public.staff_schedule_versions where staff_id=p_staff))
        || case when v_cycle is null then '{}'::jsonb else jsonb_build_object('cycleLength',v_cycle,'cycleStart',v_start) end;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.business_is_bookable(p_biz_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    select exists (
        select 1
        from public.businesses b
        where b.id = p_biz_id
          and b.is_approved is true
          and (
              (
                  exists (
                      select 1
                      from public.branches br
                      where br.biz_id = b.id
                        and br.is_active is true
                        and exists (select 1 from public.branch_working_hours h where h.branch_id = br.id)
                  )
                  and exists (
                      select 1
                      from public.services s
                      join public.service_staff ss on ss.service_id = s.id and ss.is_active is true
                      join public.staff st on st.id = ss.staff_id and st.biz_id = b.id and st.is_active is true
                      where s.biz_id = b.id
                        and s.active is true
                        and (
                            exists (
                                select 1 from public.staff_schedule_versions v
                                where v.staff_id = st.id and v.biz_id = b.id and v.kind = 'week'
                            )
                            or exists (
                                select 1 from public.staff_schedule_rules r
                                where r.staff_id = st.id
                                  and r.biz_id = b.id
                                  and r.is_active is true
                                  and case
                                      when r.kind = 'date'
                                          then r.date_on >= (now() at time zone coalesce(nullif(b.tz, ''), 'Asia/Bishkek'))::date
                                      else r.date_to is null
                                          or r.date_to >= (now() at time zone coalesce(nullif(b.tz, ''), 'Asia/Bishkek'))::date
                                  end
                            )
                            or exists (
                                select 1 from public.working_hours w
                                where w.staff_id = st.id and w.biz_id = b.id
                            )
                        )
                  )
              )
              or exists (
                  select 1
                  from public.bookings bk
                  where bk.biz_id = b.id
                    and bk.start_at > now()
                    and bk.status not in ('cancelled', 'no_show')
              )
          )
    );
$function$
;

CREATE OR REPLACE FUNCTION public.public_bookable_business_ids_for(p_audience text)
 RETURNS uuid[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_bookable uuid[];
begin
    v_bookable := public.public_bookable_business_ids();
    if p_audience is null then
        return v_bookable;
    end if;
    if p_audience not in ('women', 'men') then
        raise exception using errcode = '22023', message = 'INVALID_AUDIENCE';
    end if;
    return (
        select coalesce(array_agg(b.id order by b.id), '{}'::uuid[])
        from public.businesses b
        where b.id = any(v_bookable)
          and (
              exists (
                  select 1
                  from public.services s
                  join public.service_staff ss on ss.service_id = s.id and ss.is_active is true
                  join public.staff st on st.id = ss.staff_id and st.biz_id = b.id and st.is_active is true
                  where s.biz_id = b.id
                    and s.active is true
                    and (case when b.audience = 'all' then s.audience else b.audience end) in (p_audience, 'all')
                    and (
                        exists (
                            select 1 from public.staff_schedule_versions v
                            where v.staff_id = st.id and v.biz_id = b.id and v.kind = 'week'
                        )
                        or exists (
                            select 1 from public.staff_schedule_rules r
                            where r.staff_id = st.id
                              and r.biz_id = b.id
                              and r.is_active is true
                              and case
                                  when r.kind = 'date'
                                      then r.date_on >= (now() at time zone coalesce(nullif(b.tz, ''), 'Asia/Bishkek'))::date
                                  else r.date_to is null
                                      or r.date_to >= (now() at time zone coalesce(nullif(b.tz, ''), 'Asia/Bishkek'))::date
                              end
                        )
                        or exists (
                            select 1 from public.working_hours w
                            where w.staff_id = st.id and w.biz_id = b.id
                        )
                    )
              )
              or exists (
                  select 1
                  from public.bookings bk
                  join public.services s on s.biz_id = b.id
                       and (s.id = bk.service_id
                            or exists (select 1 from public.booking_services bs where bs.booking_id = bk.id and bs.service_id = s.id))
                  where bk.biz_id = b.id
                    and bk.start_at > now()
                    and bk.status not in ('cancelled', 'no_show')
                    and (case when b.audience = 'all' then s.audience else b.audience end) in (p_audience, 'all')
              )
          )
    );
end;
$function$
;

CREATE OR REPLACE FUNCTION private.day_off_links_near(p_biz uuid, p_week_start date, p_branches uuid[])
 RETURNS private.day_off_link[]
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    with near as (
        select s.id from public.staff s
        where s.biz_id = p_biz and s.is_active
          and (s.branch_id = any(p_branches)
               or exists (select 1 from public.staff_schedule_versions v where v.staff_id = s.id and v.branch_id = any(p_branches)
                          and ((v.kind = 'week' and v.effective_from <= p_week_start + 6)
                               or (v.kind = 'day' and v.effective_from between p_week_start and p_week_start + 6)))
               or exists (select 1 from public.staff_schedule_rules r where r.staff_id = s.id and r.is_active and r.branch_id = any(p_branches))
               or exists (select 1 from public.staff_home_branch_changes c where c.staff_id = s.id
                          and (c.to_branch_id = any(p_branches) or c.from_branch_id = any(p_branches))))
    )
    select coalesce(array_agg(row(s.id, s.branch_id, p.day, coalesce((p.planned ->> 'branch_id')::uuid, s.branch_id), p.planned ->> 'source',
                                  coalesce(jsonb_typeof(p.planned -> 'intervals') = 'array' and jsonb_array_length(p.planned -> 'intervals') > 0, false)
                              )::private.day_off_link order by s.id, p.day), '{}'::private.day_off_link[])
    from public.staff s
    join private.schedule_planned_days(array(select n.id from near n), p_week_start, p_week_start + 6, true) p on p.staff_id = s.id
$function$
;

CREATE OR REPLACE FUNCTION private.day_off_week_links(p_biz uuid, p_week_start date)
 RETURNS TABLE(staff_id uuid, home_branch_id uuid, day date, branch_id uuid, source text, has_hours boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    select s.id, s.branch_id, p.day, coalesce((p.planned ->> 'branch_id')::uuid, s.branch_id), p.planned ->> 'source',
           coalesce(jsonb_typeof(p.planned -> 'intervals') = 'array' and jsonb_array_length(p.planned -> 'intervals') > 0, false)
    from public.staff s
    join private.schedule_planned_days(array(select x.id from public.staff x where x.biz_id = p_biz and x.is_active),
                                       p_week_start, p_week_start + 6, true) p on p.staff_id = s.id
    where s.biz_id = p_biz and s.is_active
$function$
;

CREATE OR REPLACE FUNCTION private.schedule_keeps_booking(p_staff uuid, p_branch uuid, p_start timestamp with time zone, p_end timestamp with time zone)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare d jsonb; day date; tz text; a timestamp; z timestamp; biz uuid;
begin
    if public.schedule_contains_booking(p_staff, p_branch, p_start, p_end) then return true; end if;
    select s.biz_id, coalesce(b.tz, 'Asia/Bishkek') into biz, tz from public.staff s join public.businesses b on b.id = s.biz_id where s.id = p_staff;
    if biz is null or not (private.booking_on_closed_day(p_staff, biz, p_start, p_end) or private.booking_in_closed_branch(p_branch, biz, p_start, p_end)) then return false; end if;
    a := p_start at time zone tz; z := p_end at time zone tz; day := a::date;
    select p.planned into d from private.schedule_planned_days(array[p_staff], day, day, true) p;
    -- The question of schedule_contains_booking, asked of the day as if there were no absence and the branch were open.
    return coalesce((d ->> 'branch_id')::uuid = p_branch and z > a and z::date = day
        and exists (select 1 from jsonb_array_elements(d -> 'intervals') w
            where day + (w ->> 'start')::time <= a and day + (w ->> 'end')::time >= z)
        and not exists (select 1 from jsonb_array_elements(d -> 'breaks') w
            where tsrange(day + (w ->> 'start')::time, day + (w ->> 'end')::time, '[)') && tsrange(a, z, '[)')), false);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.check_booking_branch_match()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_date date;
    v_exists_in_assignments boolean;
    v_exists_in_schedule_rules boolean;
begin
    -- Explicit schedules determine the work location, without duplicate assignments.
    if exists(select 1 from public.staff_schedule_versions where staff_id=NEW.staff_id) then
        -- check_explicit_schedule_booking owns validation and locking. Do not
        -- revalidate historical bookings on unrelated financial/status updates.
        return NEW;
    end if;
    -- Дата брони
    v_date := (NEW.start_at at time zone coalesce((select nullif(btrim(z.tz),'') from public.businesses z where z.id=NEW.biz_id),'Asia/Bishkek'))::date;

    -- Проверяем, что в истории назначений есть запись для этого мастера,
    -- филиала и бизнеса, перекрывающая дату брони.
    select exists (
        select 1
        from public.staff_branch_assignments sba
        where sba.staff_id = NEW.staff_id
          and sba.branch_id = NEW.branch_id
          and sba.biz_id = NEW.biz_id
          and sba.valid_from <= v_date
          and (sba.valid_to is null or sba.valid_to >= v_date)
    )
    into v_exists_in_assignments;

    -- Также проверяем временные переводы через staff_schedule_rules
    select exists (
        select 1
        from public.staff_schedule_rules ssr
        where ssr.staff_id = NEW.staff_id
          and ssr.branch_id = NEW.branch_id
          and ssr.biz_id = NEW.biz_id
          and ssr.kind = 'date'
          and ssr.date_on = v_date
          and ssr.is_active = true
    )
    into v_exists_in_schedule_rules;

    -- Если нет ни в assignments, ни в schedule_rules - ошибка
    if not v_exists_in_assignments and not v_exists_in_schedule_rules then
        raise exception
            'Staff % is not assigned to branch % on date %',
            NEW.staff_id, NEW.branch_id, v_date
            using errcode = '22023';
    end if;

    return NEW;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.delete_branch_without_history(p_biz_id uuid, p_branch_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_staff_id uuid;
begin
    perform 1 from public.branches where id = p_branch_id and biz_id = p_biz_id for update;
    if not found then
        raise exception using errcode = 'P0002', message = 'BRANCH_NOT_FOUND';
    end if;

    -- Still used: active masters or services, or a visit package plan sold for its services.
    if exists (select 1 from public.staff where branch_id = p_branch_id and is_active)
       or exists (select 1 from public.services where branch_id = p_branch_id and active)
       or exists (select 1 from public.visit_package_plans p join public.services s on s.id = p.service_id
                   where s.branch_id = p_branch_id) then
        raise exception using errcode = 'P0001', message = 'BRANCH_IN_USE';
    end if;

    -- History of the branch, or of an inactive master homed there (ENG-69's definition);
    -- 20261220090000: payouts and package sales recorded in the branch, and payouts to such a master.
    if exists (select 1 from public.bookings where branch_id = p_branch_id)
       or exists (select 1 from public.bookings b join public.services s on s.id = b.service_id where s.branch_id = p_branch_id)
       or exists (select 1 from public.booking_services bs join public.services s on s.id = bs.service_id where s.branch_id = p_branch_id)
       or exists (select 1 from public.staff_shifts where branch_id = p_branch_id)
       or exists (select 1 from public.staff_schedule_versions where branch_id = p_branch_id)
       or exists (select 1 from public.staff_home_branch_changes where from_branch_id = p_branch_id or to_branch_id = p_branch_id)
       or exists (select 1 from public.client_promotion_usage where branch_id = p_branch_id)
       or exists (select 1 from public.client_referrals where branch_id = p_branch_id)
       or exists (select 1 from public.staff_payouts where branch_id = p_branch_id)
       or exists (select 1 from public.client_visit_packages where branch_id = p_branch_id)
       or exists (select 1 from public.staff st
                   where st.branch_id = p_branch_id
                     and (exists (select 1 from public.bookings where staff_id = st.id)
                          or exists (select 1 from public.staff_shifts where staff_id = st.id)
                          or exists (select 1 from public.staff_schedule_versions where staff_id = st.id)
                          or exists (select 1 from public.staff_home_branch_changes where staff_id = st.id)
                          or exists (select 1 from public.staff_finance_operation_logs where staff_id = st.id)
                          or exists (select 1 from public.staff_payouts where staff_id = st.id))) then
        raise exception using errcode = 'P0001', message = 'BRANCH_HAS_HISTORY';
    end if;

    for v_staff_id in select id from public.staff where branch_id = p_branch_id loop
        perform public.delete_staff_without_history(p_biz_id, v_staff_id);
    end loop;
    delete from public.staff_schedule_rules where branch_id = p_branch_id;
    delete from public.staff_branch_assignments where branch_id = p_branch_id;
    delete from public.services where branch_id = p_branch_id;
    -- Working hours, branch admins, unused promotions and metrics cascade with the branch.
    delete from public.branches where id = p_branch_id and biz_id = p_biz_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.delete_business_without_history(p_biz_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
begin
    perform 1 from public.businesses where id = p_biz_id for update;
    if not found then
        raise exception using errcode = 'P0002', message = 'BUSINESS_NOT_FOUND';
    end if;

    -- 20261220090000: payouts to masters are history too.
    if exists (select 1 from public.bookings where biz_id = p_biz_id)
       or exists (select 1 from public.staff_shifts where biz_id = p_biz_id)
       or exists (select 1 from public.staff_finance_operation_logs where biz_id = p_biz_id)
       or exists (select 1 from public.staff_schedule_versions where biz_id = p_biz_id)
       or exists (select 1 from public.staff_home_branch_changes where biz_id = p_biz_id)
       or exists (select 1 from public.client_promotion_usage where biz_id = p_biz_id)
       or exists (select 1 from public.client_referrals where biz_id = p_biz_id)
       or exists (select 1 from public.staff_payouts where biz_id = p_biz_id)
       or exists (select 1 from public.client_visit_packages cvp join public.visit_package_plans p on p.id = cvp.plan_id
                   where p.biz_id = p_biz_id) then
        raise exception using errcode = 'P0001', message = 'BUSINESS_HAS_HISTORY';
    end if;

    -- Rows without a cascading path (no foreign key, or RESTRICT to a branch) go first.
    delete from public.staff_branch_assignments where biz_id = p_biz_id;
    delete from public.staff_schedule_rules where biz_id = p_biz_id;
    delete from public.user_roles where biz_id = p_biz_id;
    update public.businesses set owner_id = null where id = p_biz_id;
    delete from public.businesses where id = p_biz_id;
end;
$function$
;

drop function private.schedule_planned_days(uuid[], date, date);
commit;

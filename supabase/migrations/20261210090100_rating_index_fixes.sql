-- Ratings v2, part 2 (docs/RATINGS_V2.md §2): rating_score stays the internal work index (0-100) that
-- only the owner and managers see. Its calculation is fixed:
--
-- calculate_staff_day_metrics
--   * the configuration is the business's active rating_biz_config, else the global one (weights and
--     the comparison window); before, the day always used the global weights;
--   * a day without shifts, clients and reviews is no day: its row is deleted, not written with the
--     discipline part only (every active master used to get a row of about 20 for every calendar day);
--   * a day without reviews does not score 0 on reviews: the reviews weight goes to the other parts in
--     proportion to their weights (avg_rating is NULL then); a day without clients leaves loyalty out
--     the same way;
--   * loyalty: the share of the day's clients who already visited this master in the previous 180 days,
--     never below 50 (new clients are not a failure); before, any second visit in all history counted;
--   * discipline: lateness as before (10 points per 30 minutes, at most 50, plus 0.3 per percent of late
--     shifts); master no-shows and salon cancellations are not told apart from the client's in the data
--     (bookings keep no cancelling side), so they are not counted (docs/RATINGS_V2.md «Реализация»).
-- calculate_branch_day_metrics / calculate_biz_day_metrics
--   * the day score is the mean of the masters' (branches') day scores weighted by their clients of the
--     day (at least 1), so a trainee with one client barely moves the salon; no rows = no day (deleted);
--   * avg_rating is weighted by reviews and NULL without reviews.
-- calculate_staff_rating / calculate_branch_rating / calculate_biz_rating
--   * the window is the business's active rating_biz_config.window_days, else the global one;
--   * an empty window keeps the last value; without any history the value is NULL («пока нет
--     данных»), never 50 or the mean of children.
-- update_all_aggregated_ratings / initialize_all_ratings: no 50 default any more.
--
-- History: the 90 days before the deploy are recomputed with the existing admin action (POST
-- /api/admin/initialize-ratings with start_date/end_date in chunks of at most 31 days, then
-- finalize_only), see docs/RATINGS_V2.md «Реализация». This file does not recompute anything itself.
--
-- Every function keeps its signature, language, SECURITY INVOKER, owner and grants (create or replace;
-- 20261119110000 left EXECUTE to service_role only). Rollback: re-create the previous bodies from
-- 20261125100000_business_time_zone_days.sql (calculate_staff_day_metrics) and the prod baseline (the rest).
begin;

set local lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.calculate_staff_day_metrics(p_staff_id uuid, p_metric_date date)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
declare
    v_biz_id uuid;
    v_branch_id uuid;
    v_tz text;
    v_w_reviews numeric;
    v_w_productivity numeric;
    v_w_loyalty numeric;
    v_w_discipline numeric;
    v_reviews_avg numeric;
    v_reviews_count integer;
    v_clients_count integer;
    v_revenue numeric;
    v_returning_count integer := 0;
    v_returning_ratio numeric;
    v_late_minutes integer;
    v_shifts_with_late integer;
    v_total_shifts integer;
    v_avg_clients_per_day numeric;
    v_reviews_score numeric;
    v_productivity_score numeric;
    v_loyalty_score numeric;
    v_discipline_score numeric;
    v_weight_sum numeric;
    v_day_score numeric;
begin
    select biz_id, branch_id into v_biz_id, v_branch_id
    from public.staff
    where id = p_staff_id;

    if v_biz_id is null then
        raise exception 'Staff not found or has no business';
    end if;

    -- The business's own configuration wins over the global one.
    select c.reviews_w, c.productivity_w, c.loyalty_w, c.discipline_w
      into v_w_reviews, v_w_productivity, v_w_loyalty, v_w_discipline
      from (
        select staff_reviews_weight as reviews_w, staff_productivity_weight as productivity_w,
               staff_loyalty_weight as loyalty_w, staff_discipline_weight as discipline_w, 1 as priority, valid_from
          from public.rating_biz_config
         where biz_id = v_biz_id and is_active = true
        union all
        select staff_reviews_weight, staff_productivity_weight, staff_loyalty_weight, staff_discipline_weight, 2, valid_from
          from public.rating_global_config
         where is_active = true
      ) c
     order by c.priority, c.valid_from desc
     limit 1;

    if not found then
        raise exception 'No active rating configuration found';
    end if;

    v_tz := coalesce((select nullif(btrim(z.tz), '') from public.businesses z where z.id = v_biz_id), 'Asia/Bishkek');

    -- Reviews of the day's bookings.
    select avg(r.rating), count(*)::integer
      into v_reviews_avg, v_reviews_count
      from public.reviews r
      join public.bookings b on b.id = r.booking_id
     where b.staff_id = p_staff_id
       and b.status in ('confirmed', 'paid')
       and date(b.start_at at time zone v_tz) = p_metric_date;

    -- Clients and revenue of the day.
    select count(distinct b.client_id)::integer, coalesce(sum(ssi.service_amount), 0)
      into v_clients_count, v_revenue
      from public.bookings b
      left join public.staff_shift_items ssi on ssi.booking_id = b.id
     where b.staff_id = p_staff_id
       and b.status in ('confirmed', 'paid')
       and date(b.start_at at time zone v_tz) = p_metric_date;

    -- Shifts of the day.
    select coalesce(sum(late_minutes), 0)::integer,
           count(*) filter (where late_minutes > 0)::integer,
           count(*)::integer
      into v_late_minutes, v_shifts_with_late, v_total_shifts
      from public.staff_shifts
     where staff_id = p_staff_id
       and shift_date = p_metric_date;

    -- No shift, no client, no review: there is no day to score. A row left by an earlier calculation goes.
    if v_total_shifts = 0 and v_clients_count = 0 and v_reviews_count = 0 then
        delete from public.staff_day_metrics where staff_id = p_staff_id and metric_date = p_metric_date;
        return;
    end if;

    -- 1. Reviews: the mean rating on 0-100; a day without reviews has no reviews part.
    if v_reviews_count > 0 then
        v_reviews_score := greatest(0, least(100, (v_reviews_avg / 5.0) * 100.0));
    end if;

    -- 2. Productivity: clients against the branch's mean day of the previous 30 days.
    select coalesce(avg(clients_count), 0) into v_avg_clients_per_day
      from public.staff_day_metrics
     where branch_id = v_branch_id
       and metric_date >= p_metric_date - 30
       and metric_date < p_metric_date;

    if v_avg_clients_per_day > 0 then
        v_productivity_score := least(100.0, (v_clients_count::numeric / v_avg_clients_per_day) * 100.0);
    else
        v_productivity_score := least(100.0, (v_clients_count::numeric / 10.0) * 100.0);
    end if;
    v_productivity_score := greatest(0, v_productivity_score);

    -- 3. Loyalty: clients of the day who already came to this master in the previous 180 days. A day of
    --    new clients scores 50, not 0; a day without clients has no loyalty part.
    if v_clients_count > 0 then
        select count(*)::integer into v_returning_count
          from (
            select distinct b.client_id
              from public.bookings b
             where b.staff_id = p_staff_id
               and b.status in ('confirmed', 'paid')
               and b.client_id is not null
               and date(b.start_at at time zone v_tz) = p_metric_date
          ) today
         where exists (
            select 1 from public.bookings p
             where p.staff_id = p_staff_id
               and p.client_id = today.client_id
               and p.status in ('confirmed', 'paid')
               and date(p.start_at at time zone v_tz) >= p_metric_date - 180
               and date(p.start_at at time zone v_tz) < p_metric_date
         );
        v_returning_ratio := (v_returning_count::numeric / v_clients_count::numeric) * 100.0;
        v_loyalty_score := greatest(50.0, least(100.0, v_returning_ratio));
    end if;

    -- 4. Discipline: 10 points per 30 minutes late (at most 50) plus 0.3 per percent of late shifts.
    if v_total_shifts > 0 then
        v_discipline_score := 100.0 - least(50.0, (v_late_minutes::numeric / 30.0) * 10.0);
        if v_shifts_with_late > 0 then
            v_discipline_score := v_discipline_score - ((v_shifts_with_late::numeric / v_total_shifts::numeric) * 100.0 * 0.3);
        end if;
    else
        v_discipline_score := 100.0;
    end if;
    v_discipline_score := greatest(0, least(100, v_discipline_score));

    -- The weighted mean of the parts the day has.
    v_weight_sum := v_w_productivity + v_w_discipline
        + case when v_reviews_score is not null then v_w_reviews else 0 end
        + case when v_loyalty_score is not null then v_w_loyalty else 0 end;
    if v_weight_sum > 0 then
        v_day_score := (
            coalesce(v_reviews_score * v_w_reviews, 0)
            + v_productivity_score * v_w_productivity
            + coalesce(v_loyalty_score * v_w_loyalty, 0)
            + v_discipline_score * v_w_discipline
        ) / v_weight_sum;
        v_day_score := round(greatest(0, least(100, v_day_score)), 2);
    end if;

    insert into public.staff_day_metrics (
        staff_id, biz_id, branch_id, metric_date,
        avg_rating, reviews_count,
        clients_count, revenue,
        returning_clients_count, returning_clients_ratio,
        late_minutes, shifts_with_late, total_shifts,
        day_score
    ) values (
        p_staff_id, v_biz_id, v_branch_id, p_metric_date,
        v_reviews_avg, v_reviews_count,
        v_clients_count, v_revenue,
        v_returning_count, v_returning_ratio,
        v_late_minutes, v_shifts_with_late, v_total_shifts,
        v_day_score
    )
    on conflict (staff_id, metric_date) do update set
        biz_id = excluded.biz_id,
        branch_id = excluded.branch_id,
        avg_rating = excluded.avg_rating,
        reviews_count = excluded.reviews_count,
        clients_count = excluded.clients_count,
        revenue = excluded.revenue,
        returning_clients_count = excluded.returning_clients_count,
        returning_clients_ratio = excluded.returning_clients_ratio,
        late_minutes = excluded.late_minutes,
        shifts_with_late = excluded.shifts_with_late,
        total_shifts = excluded.total_shifts,
        day_score = excluded.day_score,
        updated_at = timezone('utc'::text, now());
end;
$function$
;

CREATE OR REPLACE FUNCTION public.calculate_branch_day_metrics(p_branch_id uuid, p_metric_date date)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
declare
    v_biz_id uuid;
    v_rows integer;
    v_day_score numeric;
    v_total_clients integer;
    v_total_revenue numeric;
    v_avg_rating numeric;
    v_total_reviews integer;
begin
    select biz_id into v_biz_id
    from public.branches
    where id = p_branch_id;

    if v_biz_id is null then
        raise exception 'Branch not found';
    end if;

    -- The masters' day scores weighted by their clients of the day (at least 1 each).
    select count(*)::integer,
           sum(sdm.day_score * greatest(sdm.clients_count, 1)) filter (where sdm.day_score is not null)
               / nullif(sum(greatest(sdm.clients_count, 1)) filter (where sdm.day_score is not null), 0),
           coalesce(sum(sdm.clients_count), 0)::integer,
           coalesce(sum(sdm.revenue), 0),
           sum(sdm.avg_rating * sdm.reviews_count) filter (where sdm.reviews_count > 0)
               / nullif(sum(sdm.reviews_count) filter (where sdm.reviews_count > 0), 0),
           coalesce(sum(sdm.reviews_count), 0)::integer
      into v_rows, v_day_score, v_total_clients, v_total_revenue, v_avg_rating, v_total_reviews
      from public.staff_day_metrics sdm
     where sdm.branch_id = p_branch_id
       and sdm.metric_date = p_metric_date;

    if v_rows = 0 then
        delete from public.branch_day_metrics where branch_id = p_branch_id and metric_date = p_metric_date;
        return;
    end if;
    v_day_score := round(v_day_score, 2);

    insert into public.branch_day_metrics (
        branch_id, biz_id, metric_date,
        avg_staff_score, total_clients_count, total_revenue,
        avg_rating, total_reviews_count,
        day_score
    ) values (
        p_branch_id, v_biz_id, p_metric_date,
        v_day_score, v_total_clients, v_total_revenue,
        v_avg_rating, v_total_reviews,
        v_day_score
    )
    on conflict (branch_id, metric_date) do update set
        biz_id = excluded.biz_id,
        avg_staff_score = excluded.avg_staff_score,
        total_clients_count = excluded.total_clients_count,
        total_revenue = excluded.total_revenue,
        avg_rating = excluded.avg_rating,
        total_reviews_count = excluded.total_reviews_count,
        day_score = excluded.day_score,
        updated_at = timezone('utc'::text, now());
end;
$function$
;

CREATE OR REPLACE FUNCTION public.calculate_biz_day_metrics(p_biz_id uuid, p_metric_date date)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
declare
    v_rows integer;
    v_day_score numeric;
    v_total_clients integer;
    v_total_revenue numeric;
    v_avg_rating numeric;
    v_total_reviews integer;
begin
    -- The branches' day scores weighted by their clients of the day (at least 1 each).
    select count(*)::integer,
           sum(bdm.day_score * greatest(bdm.total_clients_count, 1)) filter (where bdm.day_score is not null)
               / nullif(sum(greatest(bdm.total_clients_count, 1)) filter (where bdm.day_score is not null), 0),
           coalesce(sum(bdm.total_clients_count), 0)::integer,
           coalesce(sum(bdm.total_revenue), 0),
           sum(bdm.avg_rating * bdm.total_reviews_count) filter (where bdm.total_reviews_count > 0)
               / nullif(sum(bdm.total_reviews_count) filter (where bdm.total_reviews_count > 0), 0),
           coalesce(sum(bdm.total_reviews_count), 0)::integer
      into v_rows, v_day_score, v_total_clients, v_total_revenue, v_avg_rating, v_total_reviews
      from public.branch_day_metrics bdm
     where bdm.biz_id = p_biz_id
       and bdm.metric_date = p_metric_date;

    if v_rows = 0 then
        delete from public.biz_day_metrics where biz_id = p_biz_id and metric_date = p_metric_date;
        return;
    end if;
    v_day_score := round(v_day_score, 2);

    insert into public.biz_day_metrics (
        biz_id, metric_date,
        avg_branch_score, total_clients_count, total_revenue,
        avg_rating, total_reviews_count,
        day_score
    ) values (
        p_biz_id, p_metric_date,
        v_day_score, v_total_clients, v_total_revenue,
        v_avg_rating, v_total_reviews,
        v_day_score
    )
    on conflict (biz_id, metric_date) do update set
        avg_branch_score = excluded.avg_branch_score,
        total_clients_count = excluded.total_clients_count,
        total_revenue = excluded.total_revenue,
        avg_rating = excluded.avg_rating,
        total_reviews_count = excluded.total_reviews_count,
        day_score = excluded.day_score,
        updated_at = timezone('utc'::text, now());
end;
$function$
;

CREATE OR REPLACE FUNCTION public.calculate_staff_rating(p_staff_id uuid)
 RETURNS numeric
 LANGUAGE plpgsql
AS $function$
declare
    v_biz_id uuid;
    v_window integer;
    v_avg numeric;
    v_days integer;
    v_rating numeric;
begin
    select biz_id, rating_score into v_biz_id, v_rating from public.staff where id = p_staff_id;
    if not found then
        return null;
    end if;

    select c.window_days into v_window
      from (
        select window_days, 1 as priority, valid_from from public.rating_biz_config where biz_id = v_biz_id and is_active = true
        union all
        select window_days, 2, valid_from from public.rating_global_config where is_active = true
      ) c
     order by c.priority, c.valid_from desc
     limit 1;
    if v_window is null then
        return null;
    end if;

    select avg(day_score), count(day_score)::integer into v_avg, v_days
      from public.staff_day_metrics
     where staff_id = p_staff_id
       and metric_date >= current_date - v_window
       and metric_date < current_date;

    -- An empty window keeps the last value; no history at all stays NULL («пока нет данных»).
    if v_days > 0 then
        v_rating := round(v_avg, 2);
    end if;

    update public.staff
       set rating_score = v_rating,
           rating_updated_at = timezone('utc'::text, now())
     where id = p_staff_id;

    return v_rating;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.calculate_branch_rating(p_branch_id uuid)
 RETURNS numeric
 LANGUAGE plpgsql
AS $function$
declare
    v_biz_id uuid;
    v_window integer;
    v_avg numeric;
    v_days integer;
    v_rating numeric;
begin
    select biz_id, rating_score into v_biz_id, v_rating from public.branches where id = p_branch_id;
    if not found then
        return null;
    end if;

    select c.window_days into v_window
      from (
        select window_days, 1 as priority, valid_from from public.rating_biz_config where biz_id = v_biz_id and is_active = true
        union all
        select window_days, 2, valid_from from public.rating_global_config where is_active = true
      ) c
     order by c.priority, c.valid_from desc
     limit 1;
    if v_window is null then
        return null;
    end if;

    select avg(day_score), count(day_score)::integer into v_avg, v_days
      from public.branch_day_metrics
     where branch_id = p_branch_id
       and metric_date >= current_date - v_window
       and metric_date < current_date;

    if v_days > 0 then
        v_rating := round(v_avg, 2);
    end if;

    update public.branches
       set rating_score = v_rating,
           rating_updated_at = timezone('utc'::text, now())
     where id = p_branch_id;

    return v_rating;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.calculate_biz_rating(p_biz_id uuid)
 RETURNS numeric
 LANGUAGE plpgsql
AS $function$
declare
    v_window integer;
    v_avg numeric;
    v_days integer;
    v_rating numeric;
begin
    select rating_score into v_rating from public.businesses where id = p_biz_id;
    if not found then
        return null;
    end if;

    select c.window_days into v_window
      from (
        select window_days, 1 as priority, valid_from from public.rating_biz_config where biz_id = p_biz_id and is_active = true
        union all
        select window_days, 2, valid_from from public.rating_global_config where is_active = true
      ) c
     order by c.priority, c.valid_from desc
     limit 1;
    if v_window is null then
        return null;
    end if;

    select avg(day_score), count(day_score)::integer into v_avg, v_days
      from public.biz_day_metrics
     where biz_id = p_biz_id
       and metric_date >= current_date - v_window
       and metric_date < current_date;

    if v_days > 0 then
        v_rating := round(v_avg, 2);
    end if;

    update public.businesses
       set rating_score = v_rating,
           rating_updated_at = timezone('utc'::text, now())
     where id = p_biz_id;

    return v_rating;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.update_all_aggregated_ratings()
 RETURNS void
 LANGUAGE plpgsql
AS $function$
declare
    r record;
begin
    for r in select id from public.staff where is_active = true loop
        begin
            perform public.calculate_staff_rating(r.id);
        exception when others then
            raise notice 'Error calculating staff rating for staff_id=%: %', r.id, SQLERRM;
        end;
    end loop;

    for r in select id from public.branches where is_active = true loop
        begin
            perform public.calculate_branch_rating(r.id);
        exception when others then
            raise notice 'Error calculating branch rating for branch_id=%: %', r.id, SQLERRM;
        end;
    end loop;

    for r in select id from public.businesses where is_approved = true loop
        begin
            perform public.calculate_biz_rating(r.id);
        exception when others then
            raise notice 'Error calculating biz rating for biz_id=%: %', r.id, SQLERRM;
        end;
    end loop;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.initialize_all_ratings(p_days_back integer DEFAULT 30)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
declare
    v_end_date date;
begin
    if not exists (select 1 from public.rating_global_config where is_active = true) then
        raise exception 'No active rating configuration found';
    end if;

    v_end_date := (timezone('Asia/Bishkek', now()))::date - 1;
    perform public.recalculate_ratings_for_date_range(v_end_date - p_days_back, v_end_date);
    perform public.update_all_aggregated_ratings();
end;
$function$
;

commit;

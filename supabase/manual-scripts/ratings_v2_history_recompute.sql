-- Ratings v2 (docs/RATINGS_V2.md §2): recompute the internal work index for the last 90 days with the
-- fixed formula of 20261210090100_rating_index_fixes.sql. Run once, after that migration is applied,
-- as the postgres role (SQL editor) or service_role. Not part of the migration chain.
--
-- What it does:
--   1. clears rating_score of every master, branch and business, so values of the old formula (the
--      «last known value» fallback) do not survive: no history = NULL («Пока нет данных»);
--   2. recomputes the day metrics of the 90 days before today (Asia/Bishkek) in three chunks; days
--      without shifts, clients and reviews lose their old rows;
--   3. recomputes the aggregates (window from rating_biz_config, else rating_global_config).
--
-- The same can be done from the admin panel: POST /api/admin/initialize-ratings with start_date/end_date
-- in chunks of at most 31 days, then {"finalize_only": true} (step 1 is then skipped: old values of
-- entities without metrics in their window stay until they get new days).
--
-- Duration: one subtransaction per master, branch and business per day; on the current prod size
-- (a handful of businesses) seconds. Run each statement separately if the editor has a statement timeout.

update public.staff set rating_score = null, rating_updated_at = now() where rating_score is not null;
update public.branches set rating_score = null, rating_updated_at = now() where rating_score is not null;
update public.businesses set rating_score = null, rating_updated_at = now() where rating_score is not null;

select public.recalculate_ratings_for_date_range((timezone('Asia/Bishkek', now()))::date - 90, (timezone('Asia/Bishkek', now()))::date - 61);
select public.recalculate_ratings_for_date_range((timezone('Asia/Bishkek', now()))::date - 60, (timezone('Asia/Bishkek', now()))::date - 31);
select public.recalculate_ratings_for_date_range((timezone('Asia/Bishkek', now()))::date - 30, (timezone('Asia/Bishkek', now()))::date - 1);

select public.update_all_aggregated_ratings();

-- Check: no 50 defaults, the share of NULLs, the spread of the index.
select 'staff' as level, count(*) filter (where rating_score is null) as no_data, count(*) filter (where rating_score = 50) as fifty,
       round(min(rating_score), 1) as min, round(avg(rating_score), 1) as avg, round(max(rating_score), 1) as max
  from public.staff where is_active
union all
select 'branches', count(*) filter (where rating_score is null), count(*) filter (where rating_score = 50),
       round(min(rating_score), 1), round(avg(rating_score), 1), round(max(rating_score), 1)
  from public.branches where is_active
union all
select 'businesses', count(*) filter (where rating_score is null), count(*) filter (where rating_score = 50),
       round(min(rating_score), 1), round(avg(rating_score), 1), round(max(rating_score), 1)
  from public.businesses where is_approved;

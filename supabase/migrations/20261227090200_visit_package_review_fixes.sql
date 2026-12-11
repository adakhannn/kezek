-- Visit packages fix pack, the architect's review fixes (CODE_REVIEW.md of 11 Dec 2026; lead decisions of the same day;
-- docs/FINANCE_RULES.md «Пакеты визитов»). Runs after 20261227090000 and 20261227090100.
--
-- S1. "Sold after the visit" decides on the line's created_at only: a package never takes a booking whose shift line
--     was entered before the sale, whatever the line carries (a promotion saved later no longer lets the package in,
--     so a cash/promotion line never flips to the package at the close). created_at is not in the save's update list.
-- S3. The sale without a branch: the plan's only branch, else the business's only active branch, else
--     PACKAGE_BRANCH_REQUIRED (installed app builds send no branch).
-- S5. A cancel is refused (PT409 PACKAGE_VISIT_PENDING) while an open shift has a line the close would pay from this
--     package (a previewed visit not yet debited): the refund would count that visit as unused.
-- S6. A revert leaves the line at its normal price; nothing re-debits it automatically. Only a line saved again with
--     the package explicitly chosen (shift item "packageId" -> staff_shift_items.package_requested_id) is re-debited,
--     from that package, by the save preview and the close.
-- S7. Clients do not read the audit columns of client_visit_packages (cancel_reason, cancelled_by, cancel_request_id,
--     request_id, sold_by): column-level SELECT for authenticated, nothing for anon. The server reads with the service role.
-- S8. The discount rule of a card plan is checked on insert and when price / discount_type / discount_value change,
--     not on a rename or a switch-off: a legacy card plan without a discount can still be renamed and switched off.
-- N5. One package visit covers one line of its service: a second line of the same service is paid as usual.
-- N6. The services a package does not cover get the usual promotion rules: the promotion is priced on the uncovered
--     part, recorded in client_promotion_usage and folded into the package snapshot (subscription_applied.promotion);
--     bookings.promotion_applied stays empty, so a booking still carries one benefit snapshot. A revert of the package
--     visit removes that promotion use too. The card-vs-promotion choice compares the promotion on the whole booking with
--     the card on its line plus the promotion on the rest.
-- N8. Cancelling an expired package refunds 0: unused visits of an expired package are forfeited.
-- S4 (reports): every use in read_visit_package_finance carries packageCancelled / packageCancelledAt, so the site hides «Отменить списание»
--     for a cancelled package.
-- Every business refusal raises P0001/P0002/22023/PT409 - never 40001/40P01 (20261226090600).
--
-- Redefined from 20261227090000: private.visit_package_quote, public.get_applicable_visit_package_for_booking,
--   public.apply_visit_package_to_booking_impl_20261109, public.update_booking_status_with_promotion,
--   private.rebase_visit_package_benefit, public.revert_visit_package_use, public.sell_visit_package,
--   public.save_staff_shift_command_internal_v1, public.close_staff_shift_command; private.reapply_visit_package(uuid)
--   is replaced by private.reapply_visit_package(uuid, uuid). From 20261227090100: public.cancel_visit_package_sale,
--   public.read_visit_package_finance. From 20261226090400: private.promotion_candidate.
-- New: private.visit_package_plans_card_terms() (trigger), private.promotion_candidate_on_base,
--   private.visit_package_pick, private.debit_visit_package; column staff_shift_items.package_requested_id.
--
-- Rollback: re-run the definitions of the functions above from 20261227090000 / 20261227090100 / 20261226090400; drop
-- functions private.visit_package_pick(uuid,uuid), private.debit_visit_package(uuid,uuid),
-- private.promotion_candidate_on_base(uuid,numeric), private.reapply_visit_package(uuid,uuid) and trigger
-- visit_package_plans_card_terms (with its function); re-add visit_package_plans_card_discount_check as in 20261227090000
-- (NOT VALID); `grant select on public.client_visit_packages to authenticated`; the column package_requested_id can stay
-- (nullable, unused by the old code). Promotion uses written for uncovered services (usage_data ? 'with_package') stay valid.
begin;
set local lock_timeout = '5s';

-- ---------------------------------------------------------------- S8: the card terms rule on writes that change them
alter table public.visit_package_plans drop constraint if exists visit_package_plans_card_discount_check;
create or replace function private.visit_package_plans_card_terms()
returns trigger language plpgsql set search_path = pg_catalog, public as $$
begin
    if tg_op = 'UPDATE' and new.price is not distinct from old.price and new.discount_type is not distinct from old.discount_type
        and new.discount_value is not distinct from old.discount_value then
        return new;
    end if;
    -- A discount card gives something: percent 1..100 or a price per visit > 0. A prepaid plan (price) ignores it.
    if new.price is null and not (coalesce(new.discount_value, 0) > 0
            and (new.discount_type is distinct from 'percent' or new.discount_value between 1 and 100)) then
        raise exception using errcode = '23514', message = 'visit_package_plans_card_discount_check',
            constraint = 'visit_package_plans_card_discount_check', schema = 'public', table = 'visit_package_plans';
    end if;
    return new;
end;
$$;
revoke all on function private.visit_package_plans_card_terms() from public;
drop trigger if exists visit_package_plans_card_terms on public.visit_package_plans;
create trigger visit_package_plans_card_terms before insert or update on public.visit_package_plans
    for each row execute function private.visit_package_plans_card_terms();

-- ---------------------------------------------------------------- S7: clients read their packages without the audit
revoke select on table public.client_visit_packages from anon, authenticated;
grant select (id, client_id, plan_id, remaining_visits, valid_until, purchased_at, created_at, visits_total, sale_price,
    payment_method, branch_id, client_name, kind, service_id, branch_ids, discount_type, discount_value,
    plan_name_ru, plan_name_ky, plan_name_en, cancelled_at, refund_amount) on table public.client_visit_packages to authenticated;

-- ---------------------------------------------------------------- S6: the package a manager chose for a re-debit
alter table public.staff_shift_items add column if not exists package_requested_id uuid;
comment on column public.staff_shift_items.package_requested_id is
    'The package chosen when the line was saved after its package visit was reverted (20261227090200): only then is the booking debited again, from that package. Not a foreign key: checked by the save.';

-- ---------------------------------------------------------------- N5: one visit covers one line of its service
create or replace function private.visit_package_quote(p_booking_id uuid, p_package_id uuid, p_base numeric default null)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_pkg record; v_covered_catalog numeric; v_covered_lines integer; v_other_lines integer;
    v_base numeric; v_covered numeric; v_uncovered numeric; v_final_covered numeric;
begin
    select cvp.id, cvp.kind, cvp.service_id, cvp.discount_type, cvp.discount_value into v_pkg
      from public.client_visit_packages cvp where cvp.id = p_package_id;
    if not found then return null; end if;
    with lines as (
        select bs.service_id, s.price_from, s.price_to
          from public.booking_services bs left join public.services s on s.id = bs.service_id
         where bs.booking_id = p_booking_id
        union all
        select b.service_id, s.price_from, s.price_to
          from public.bookings b left join public.services s on s.id = b.service_id
         where b.id = p_booking_id
           and not exists (select 1 from public.booking_services bs where bs.booking_id = p_booking_id)
    ), priced as (
        select service_id,
            case when price_from is not null and price_to is not null then round((price_from::numeric + price_to::numeric) / 2, 2)
                else coalesce(price_from, price_to, 0)::numeric end as price,
            (v_pkg.service_id is null or service_id = v_pkg.service_id) as covered
        from lines
    )
    -- 20261227090200 (N5): a package of one service covers one line of it; a service-less package the whole booking.
    select case when v_pkg.service_id is null then coalesce(sum(price) filter (where covered), 0)
                else coalesce(max(price) filter (where covered), 0) end,
           count(*) filter (where covered), count(*) filter (where not covered)
      into v_covered_catalog, v_covered_lines, v_other_lines
      from priced;
    if v_covered_lines = 0 then return null; end if;
    if v_pkg.service_id is not null and v_covered_lines > 1 then
        v_other_lines := v_other_lines + v_covered_lines - 1;
    end if;
    v_base := greatest(coalesce(p_base, private.promotion_base_amount(p_booking_id), 0), 0);
    v_covered := case when v_other_lines = 0 then v_base else least(v_covered_catalog, v_base) end;
    v_uncovered := v_base - v_covered;
    if v_pkg.kind = 'prepaid' then
        return jsonb_build_object('kind', 'prepaid', 'base_amount', v_base, 'covered_amount', v_covered,
            'uncovered_amount', v_uncovered, 'discount_amount', 0);
    end if;
    v_final_covered := greatest(0, case when v_pkg.discount_type = 'percent'
        then round(v_covered * (1 - least(greatest(v_pkg.discount_value, 0), 100) / 100), 2)
        else least(greatest(v_pkg.discount_value, 0), v_covered) end);
    return jsonb_build_object('kind', 'discount_card', 'base_amount', v_base, 'covered_amount', v_covered,
        'uncovered_amount', v_uncovered, 'discount_amount', v_covered - v_final_covered,
        'final_covered', v_final_covered, 'final_amount', v_final_covered + v_uncovered);
end;
$$;
revoke all on function private.visit_package_quote(uuid, uuid, numeric) from public;

-- ---------------------------------------------------------------- N6: a promotion priced on a given base
create or replace function private.promotion_candidate_on_base(p_booking_id uuid, p_base numeric)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
    v_booking public.bookings;
    v_promotion public.branch_promotions;
    v_base numeric; v_final numeric; v_percent integer;
begin
    select * into v_booking from public.bookings where id = p_booking_id;
    if not found or v_booking.client_id is null then return null; end if;
    select p.* into v_promotion
      from public.branch_promotions p
     where p.branch_id = v_booking.branch_id and p.biz_id = v_booking.biz_id
       and p.promotion_type in ('free_after_n_visits', 'first_visit_discount')
       and public.can_use_promotion(v_booking.client_id, v_booking.branch_id, p.id, p_booking_id)
     order by case p.promotion_type when 'first_visit_discount' then 1 else 2 end, p.id
     limit 1;
    if not found then return null; end if;
    -- No base given: the amount being saved, the saved line, else the catalog (R4).
    v_base := greatest(coalesce(p_base, private.promotion_base_amount(p_booking_id), 0), 0);
    if v_promotion.promotion_type = 'free_after_n_visits' then
        v_percent := 100; v_final := 0;
    else
        v_percent := private.promotion_int_param(v_promotion.params, 'discount_percent', 1, 100);
        v_final := round(v_base * (100 - v_percent) / 100, 2);
    end if;
    return jsonb_build_object(
        'promotion_id', v_promotion.id,
        'promotion_type', v_promotion.promotion_type,
        'promotion_title', v_promotion.title_ru,
        'original_amount', v_base,
        'final_amount', v_final,
        'discount_percent', v_percent,
        'discount_amount', v_base - v_final);
end;
$$;
revoke all on function private.promotion_candidate_on_base(uuid, numeric) from public;

create or replace function private.promotion_candidate(p_booking_id uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
begin
    return private.promotion_candidate_on_base(p_booking_id, null);
end;
$$;
revoke all on function private.promotion_candidate(uuid) from public;

-- ---------------------------------------------------------------- the pick (S1, and S5/S6 read it too)
-- The package that would pay a booking, whatever its status: the lookup's rules without the access check.
-- p_only: only that package (S6, a re-debit with the package chosen).
create or replace function private.visit_package_pick(p_booking_id uuid, p_only uuid default null)
returns uuid language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare v_booking record; v_package_id uuid; v_day date; v_services uuid[];
begin
    select b.id, b.biz_id, b.client_id, b.branch_id, b.service_id, b.start_at, coalesce(z.tz, 'Asia/Bishkek') as tz
      into v_booking
      from public.bookings b
      join public.businesses z on z.id = b.biz_id
     where b.id = p_booking_id;
    if v_booking.client_id is null
        or exists(select 1 from public.client_visit_package_uses where booking_id=p_booking_id and reverted_at is null) then return null; end if;
    -- 20261220090000: the package must be valid on the visit's business-local date.
    v_day := coalesce((v_booking.start_at at time zone v_booking.tz)::date, (now() at time zone v_booking.tz)::date);
    v_services := array(select bs.service_id from public.booking_services bs where bs.booking_id = p_booking_id
        union select v_booking.service_id where v_booking.service_id is not null
            and not exists (select 1 from public.booking_services bs where bs.booking_id = p_booking_id));
    -- The package's own terms (D1); a cancelled package never matches; a prepaid package first, then the card that
    -- gives the most, then the earliest expiry; a card giving nothing does not use a visit (M4). Not a visit before the
    -- sale, nor a booking whose shift line was entered before the sale (S1: created_at only, whatever the line
    -- carries); not a package already reverted for this booking (M2).
    select cvp.id into v_package_id
    from public.client_visit_packages cvp
    join public.visit_package_plans p on p.id = cvp.plan_id
    cross join lateral (select case when cvp.kind = 'prepaid' then null
        else coalesce((private.visit_package_quote(p_booking_id, cvp.id) ->> 'discount_amount')::numeric, 0) end as card_benefit) q
    where cvp.client_id = v_booking.client_id and p.biz_id = v_booking.biz_id
        and (p_only is null or cvp.id = p_only)
        and cvp.cancelled_at is null and cvp.remaining_visits > 0 and cvp.valid_until >= v_day
        and (v_booking.start_at is null or cvp.purchased_at <= v_booking.start_at)
        and (cvp.service_id is null or cvp.service_id = any(v_services))
        and (cvp.branch_ids is null or array_length(cvp.branch_ids, 1) is null or v_booking.branch_id = any(cvp.branch_ids))
        and not exists (select 1 from public.client_visit_package_uses u
            where u.booking_id = p_booking_id and u.client_visit_package_id = cvp.id)
        and not exists (select 1 from public.staff_shift_items i
            where i.booking_id = p_booking_id and i.created_at < cvp.purchased_at)
        and (cvp.kind = 'prepaid' or q.card_benefit > 0)
    order by (cvp.kind <> 'prepaid'), q.card_benefit desc nulls first, cvp.valid_until, cvp.id
    limit 1;
    return v_package_id;
end;
$$;
revoke all on function private.visit_package_pick(uuid, uuid) from public;

CREATE OR REPLACE FUNCTION public.get_applicable_visit_package_for_booking(p_booking_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
begin
    perform public.assert_booking_finance_access(p_booking_id);
    if not exists(select 1 from public.bookings where id=p_booking_id and status='paid') then return null; end if;
    -- 20261227090200: the rules live in private.visit_package_pick (S1: a line entered before the sale excludes it).
    return private.visit_package_pick(p_booking_id);
end;
$function$;

-- ---------------------------------------------------------------- the debit (N6: a promotion on the uncovered part)
create or replace function private.debit_visit_package(p_booking_id uuid, p_package_id uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
    v_pkg public.client_visit_packages%rowtype;
    v_booking record;
    v_quote jsonb;
    v_final_amount numeric;
    v_visit_amount numeric;
    v_package_amount numeric := 0;
    v_discount numeric := 0;
    v_remaining_after int;
    v_used numeric;
    v_prepaid boolean;
    v_uncovered numeric;
    v_promo jsonb;
    v_usage jsonb;
begin
    if p_package_id is not null then
        select * into v_pkg from public.client_visit_packages where id = p_package_id;
        v_quote := private.visit_package_quote(p_booking_id, p_package_id);
    end if;
    if v_pkg.id is null or v_quote is null then
        return jsonb_build_object('applied', false, 'reason', 'No applicable visit package');
    end if;
    v_prepaid := v_pkg.kind = 'prepaid';
    v_uncovered := greatest(coalesce((v_quote ->> 'uncovered_amount')::numeric, 0), 0);
    select b.id, b.client_id, b.biz_id, b.branch_id into v_booking from public.bookings b where b.id = p_booking_id;
    -- N6: the services the package does not cover get the usual promotion rules, priced on their part. One promotion
    -- decision at a time per client and business (R3), taken before the package row as the card path does.
    if v_uncovered > 0 and v_booking.client_id is not null then
        perform pg_advisory_xact_lock(hashtextextended('promotion:'||v_booking.client_id::text||':'||v_booking.biz_id::text, 0));
        v_promo := private.promotion_candidate_on_base(p_booking_id, v_uncovered);
    end if;

    update public.client_visit_packages
    set remaining_visits = remaining_visits - 1
    where id = p_package_id
      and remaining_visits > 0
      and cancelled_at is null
    returning remaining_visits into v_remaining_after;

    if v_remaining_after is null then
        return jsonb_build_object('applied', false, 'reason', 'Package visit count race');
    end if;

    if v_prepaid then
        -- A prepaid visit is worth sale_price / visits (rounded to the tyiyn, half up); the last visit takes
        -- the remainder, so the visits of a package add up to its sale price exactly.
        if v_remaining_after = 0 then
            select coalesce(sum(u.visit_amount), 0) into v_used
            from public.client_visit_package_uses u
            where u.client_visit_package_id = p_package_id and u.reverted_at is null;
            v_visit_amount := greatest(0, v_pkg.sale_price - v_used);
        else
            v_visit_amount := least(v_pkg.sale_price, round(v_pkg.sale_price / v_pkg.visits_total, 2));
        end if;
        v_package_amount := v_visit_amount;
        v_final_amount := v_visit_amount + v_uncovered;
    else
        v_visit_amount := (v_quote ->> 'final_covered')::numeric;
        v_discount := (v_quote ->> 'discount_amount')::numeric;
        v_final_amount := (v_quote ->> 'final_amount')::numeric;
    end if;

    if v_promo is not null then
        v_final_amount := v_final_amount - v_uncovered + (v_promo ->> 'final_amount')::numeric;
        v_discount := v_discount + (v_promo ->> 'discount_amount')::numeric;
        v_usage := jsonb_build_object('original_amount', v_promo -> 'original_amount',
            'final_amount', v_promo -> 'final_amount', 'discount_percent', v_promo -> 'discount_percent',
            'with_package', p_package_id, 'applied_at', now());
        if v_promo ->> 'promotion_type' = 'free_after_n_visits' then
            v_usage := v_usage || jsonb_build_object('visit_count',
                public.get_client_visit_count(v_booking.client_id, v_booking.branch_id, p_booking_id) + 1);
        end if;
        insert into public.client_promotion_usage(client_id, branch_id, biz_id, promotion_id, promotion_type, booking_id, usage_data)
        values (v_booking.client_id, v_booking.branch_id, v_booking.biz_id, (v_promo ->> 'promotion_id')::uuid,
            (v_promo ->> 'promotion_type')::public.promotion_type, p_booking_id, v_usage);
    end if;

    insert into public.client_visit_package_uses (client_visit_package_id, booking_id, visit_amount)
    values (p_package_id, p_booking_id, v_visit_amount);

    update public.bookings
    set subscription_applied = jsonb_build_object(
        'plan_id', v_pkg.plan_id,
        'plan_name_ru', v_pkg.plan_name_ru,
        'plan_name_ky', v_pkg.plan_name_ky,
        'plan_name_en', v_pkg.plan_name_en,
        'client_visit_package_id', p_package_id,
        'kind', v_pkg.kind,
        'final_amount', v_final_amount,
        'visit_amount', v_visit_amount,
        'package_amount', v_package_amount,
        'discount_amount', v_discount,
        'base_amount', (v_quote ->> 'base_amount')::numeric,
        'covered_amount', (v_quote ->> 'covered_amount')::numeric,
        'uncovered_amount', v_uncovered,
        'remaining_after', v_remaining_after,
        'visits_total', v_pkg.visits_total,
        'applied_at', now()
    ) || case when v_prepaid then jsonb_build_object('prepaid', true, 'sale_price', v_pkg.sale_price) else '{}'::jsonb end
      || case when v_promo is not null then jsonb_build_object('promotion', v_promo) else '{}'::jsonb end
    where id = p_booking_id;

    return jsonb_build_object(
        'applied', true,
        'plan_id', v_pkg.plan_id,
        'plan_name_ru', v_pkg.plan_name_ru,
        'promotion_title', v_pkg.plan_name_ru,
        'final_amount', v_final_amount,
        'remaining_after', v_remaining_after,
        'prepaid', v_prepaid
    );
end;
$$;
revoke all on function private.debit_visit_package(uuid, uuid) from public;

CREATE OR REPLACE FUNCTION public.apply_visit_package_to_booking_impl_20261109(p_booking_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_cvp_id uuid;
begin
    v_cvp_id := public.get_applicable_visit_package_for_booking(p_booking_id);
    if v_cvp_id is null then
        return jsonb_build_object('applied', false, 'reason', 'No applicable visit package');
    end if;
    -- 20261227090200: the debit itself (with N6) is private.debit_visit_package.
    return private.debit_visit_package(p_booking_id, v_cvp_id);
end;
$function$;

-- ---------------------------------------------------------------- M4/N6: a settled benefit re-based on a typed amount
create or replace function private.rebase_visit_package_benefit(p_booking_id uuid, p_base numeric)
returns void language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_sub jsonb; v_package uuid; v_quote jsonb; v_visit numeric; v_final numeric; v_discount numeric;
    v_uncovered numeric; v_promo jsonb; v_promo_final numeric;
begin
    select subscription_applied into v_sub from public.bookings where id = p_booking_id;
    v_package := nullif(v_sub ->> 'client_visit_package_id', '')::uuid;
    if v_package is null or p_base is null or p_base <= 0 then return; end if;
    v_quote := private.visit_package_quote(p_booking_id, v_package, p_base);
    if v_quote is null then return; end if;
    v_uncovered := greatest(coalesce((v_quote ->> 'uncovered_amount')::numeric, 0), 0);
    if coalesce((v_sub ->> 'prepaid')::boolean, false) then
        v_visit := coalesce((v_sub ->> 'visit_amount')::numeric, (v_sub ->> 'package_amount')::numeric, (v_sub ->> 'final_amount')::numeric, 0);
        v_final := v_visit + v_uncovered;
        v_discount := 0;
    else
        v_visit := (v_quote ->> 'final_covered')::numeric;
        v_final := (v_quote ->> 'final_amount')::numeric;
        v_discount := (v_quote ->> 'discount_amount')::numeric;
    end if;
    -- N6: the promotion on the uncovered part follows the new amount, with its percent (a free visit stays free).
    if jsonb_typeof(v_sub -> 'promotion') = 'object' then
        v_promo := v_sub -> 'promotion';
        v_promo_final := case when v_promo ->> 'promotion_type' = 'free_after_n_visits' then 0
            else round(v_uncovered * (100 - least(greatest(coalesce((v_promo ->> 'discount_percent')::numeric, 0), 0), 100)) / 100, 2) end;
        v_final := v_final - v_uncovered + v_promo_final;
        v_discount := v_discount + v_uncovered - v_promo_final;
        v_promo := v_promo || jsonb_build_object('original_amount', v_uncovered, 'final_amount', v_promo_final,
            'discount_amount', v_uncovered - v_promo_final);
        update public.client_promotion_usage set usage_data = coalesce(usage_data, '{}'::jsonb)
            || jsonb_build_object('original_amount', v_uncovered, 'final_amount', v_promo_final, 'rebased_at', now())
         where booking_id = p_booking_id and usage_data ? 'with_package';
    end if;
    v_sub := v_sub || jsonb_build_object('base_amount', (v_quote ->> 'base_amount')::numeric,
        'covered_amount', (v_quote ->> 'covered_amount')::numeric, 'uncovered_amount', v_uncovered,
        'visit_amount', v_visit, 'package_amount', case when coalesce((v_sub ->> 'prepaid')::boolean, false) then v_visit else 0 end,
        'discount_amount', v_discount, 'final_amount', v_final, 'rebased_at', now())
        || case when v_promo is not null then jsonb_build_object('promotion', v_promo) else '{}'::jsonb end;
    if not coalesce((v_sub ->> 'prepaid')::boolean, false) then
        update public.client_visit_package_uses set visit_amount = v_visit
         where booking_id = p_booking_id and client_visit_package_id = v_package and reverted_at is null;
    end if;
    update public.bookings set subscription_applied = v_sub where id = p_booking_id;
end;
$$;
revoke all on function private.rebase_visit_package_benefit(uuid, numeric) from public;

-- ---------------------------------------------------------------- S6: a re-debit only from the package chosen
drop function if exists private.reapply_visit_package(uuid);
create or replace function private.reapply_visit_package(p_booking_id uuid, p_package_id uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_result jsonb; v_package uuid;
begin
    perform 1 from public.bookings where id = p_booking_id for update;
    if p_package_id is null or not private.visit_package_retry_due(p_booking_id) then return null; end if;
    v_package := private.visit_package_pick(p_booking_id, p_package_id);
    if v_package is null then
        return jsonb_build_object('applied', false, 'reason', 'No applicable visit package');
    end if;
    v_result := private.debit_visit_package(p_booking_id, v_package);
    if v_result ->> 'reason' = 'Package visit count race' then
        raise exception using errcode = 'PT409', message = 'PACKAGE_CHANGED';
    end if;
    return v_result;
end;
$$;
revoke all on function private.reapply_visit_package(uuid, uuid) from public;

-- ---------------------------------------------------------------- settlement: prepaid, then card (+N6) vs promotion
CREATE OR REPLACE FUNCTION public.update_booking_status_with_promotion(p_booking_id uuid, p_new_status public.booking_status)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_booking record; v_result jsonb; v_package uuid; v_candidate jsonb; v_skip_package boolean := false;
    v_promotion_benefit numeric; v_quote jsonb; v_card_benefit numeric;
begin
    select * into v_booking from public.bookings where id=p_booking_id for update;
    if not found then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    perform public.assert_finance_access(v_booking.biz_id,v_booking.staff_id);
    if p_new_status='paid' and v_booking.status='paid' then
        return jsonb_build_object('applied',v_booking.subscription_applied is not null or v_booking.promotion_applied is not null,
            'already_paid',true)||coalesce(v_booking.subscription_applied,v_booking.promotion_applied,'{}'::jsonb);
    end if;
    perform public.update_booking_status_no_check(p_booking_id,p_new_status);
    if p_new_status<>'paid' then return jsonb_build_object('applied',false,'reason','Status is not paid'); end if;
    if v_booking.client_id is not null
        and not exists(select 1 from public.client_visit_package_uses where booking_id=p_booking_id and reverted_at is null) then
        -- A prepaid package comes first (N5: it is picked before any card); only a discount card competes.
        v_package:=public.get_applicable_visit_package_for_booking(p_booking_id);
        if v_package is not null and exists(select 1 from public.client_visit_packages where id=v_package and kind='discount_card') then
            perform pg_advisory_xact_lock(hashtextextended('promotion:'||v_booking.client_id::text||':'||v_booking.biz_id::text,0));
            v_candidate:=private.promotion_candidate(p_booking_id);
            if v_candidate is not null then
                -- M4: both benefits on the same base. 20261227090200 (N6): the card gives its discount on its line plus
                -- the promotion on the other services; the promotion alone gives its discount on the whole booking.
                -- A tie keeps the card.
                v_promotion_benefit:=coalesce((v_candidate->>'discount_amount')::numeric,0);
                v_quote:=private.visit_package_quote(p_booking_id,v_package);
                v_card_benefit:=coalesce((v_quote->>'discount_amount')::numeric,0);
                if coalesce((v_quote->>'uncovered_amount')::numeric,0)>0 then
                    v_card_benefit:=v_card_benefit+coalesce((private.promotion_candidate_on_base(p_booking_id,
                        (v_quote->>'uncovered_amount')::numeric)->>'discount_amount')::numeric,0);
                end if;
                v_skip_package:=v_promotion_benefit>v_card_benefit;
            end if;
        end if;
    end if;
    if not v_skip_package then
        v_result:=public.apply_visit_package_to_booking(p_booking_id);
        if v_result->>'applied'='true' then return v_result; end if;
        -- A failed concurrent package debit is an operational failure, not permission to grant another benefit.
        if v_result->>'reason'='Package visit count race' then
            raise exception using errcode='PT409',message='PACKAGE_CHANGED';
        end if;
    end if;
    v_result:=public.apply_promotion_to_booking(p_booking_id);
    if v_result ? 'error' then raise exception using errcode='P0001',message='PROMOTION_APPLICATION_FAILED'; end if;
    return coalesce(v_result,jsonb_build_object('applied',false));
end;
$function$;

-- ---------------------------------------------------------------- revert of a wrong debit (S6, N6)
CREATE OR REPLACE FUNCTION public.revert_visit_package_use(p_biz_id uuid, p_actor_id uuid, p_use_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_booking_id uuid; v_use record; v_reason text; v_remaining integer; v_shift_id uuid; v_sub jsonb; v_line record;
    v_restore numeric; v_tz text;
begin
    if coalesce(nullif(current_setting('role',true),'none'),session_user) not in ('service_role','postgres','supabase_admin') then
        raise exception using errcode='42501',message='FINANCE_FORBIDDEN';
    end if;
    if p_biz_id is null or p_use_id is null then raise exception using errcode='P0002',message='PACKAGE_USE_NOT_FOUND'; end if;
    if not public.finance_can_manage_business(p_actor_id,p_biz_id) then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    v_reason:=btrim(coalesce(p_reason,''));
    if length(v_reason)<3 or length(v_reason)>500 then raise exception using errcode='22023',message='PACKAGE_REVERT_REASON_REQUIRED'; end if;
    -- The lock order of save and close: the master, the shift, the booking, then the package.
    select u.booking_id into v_booking_id from public.client_visit_package_uses u
      join public.client_visit_packages cvp on cvp.id=u.client_visit_package_id
      join public.visit_package_plans p on p.id=cvp.plan_id
     where u.id=p_use_id and p.biz_id=p_biz_id;
    if v_booking_id is not null then
        select i.shift_id into v_shift_id from public.staff_shift_items i join public.staff_shifts sh on sh.id=i.shift_id
         where i.booking_id=v_booking_id and sh.biz_id=p_biz_id limit 1;
        if v_shift_id is not null then
            perform 1 from public.staff s join public.staff_shifts sh on sh.staff_id=s.id where sh.id=v_shift_id for update of s;
            perform 1 from public.staff_shifts where id=v_shift_id for update;
        end if;
        perform 1 from public.bookings where id=v_booking_id for update;
    end if;
    select u.id,u.booking_id,u.reverted_at,u.used_at,u.client_visit_package_id as package_id,cvp.cancelled_at into v_use
      from public.client_visit_package_uses u
      join public.client_visit_packages cvp on cvp.id=u.client_visit_package_id
      join public.visit_package_plans p on p.id=cvp.plan_id
     where u.id=p_use_id and p.biz_id=p_biz_id
     for update of u,cvp;
    if not found then raise exception using errcode='P0002',message='PACKAGE_USE_NOT_FOUND'; end if;
    if v_use.reverted_at is not null then
        select remaining_visits into v_remaining from public.client_visit_packages where id=v_use.package_id;
        return jsonb_build_object('useId',v_use.id,'packageId',v_use.package_id,'remainingVisits',v_remaining,'alreadyReverted',true);
    end if;
    -- A cancelled sale was refunded with this visit counted; giving the visit back would change that money.
    if v_use.cancelled_at is not null then raise exception using errcode='PT409',message='PACKAGE_CANCELLED'; end if;
    -- A closed shift already counted the visit; its money is not edited after the close. A use whose booking
    -- was deleted (L7): refused when a shift of the business closed on the use's business day.
    if v_use.booking_id is not null and exists(select 1 from public.staff_shift_items i join public.staff_shifts sh on sh.id=i.shift_id
        where i.booking_id=v_use.booking_id and sh.status='closed') then
        raise exception using errcode='22023',message='PACKAGE_USE_SHIFT_CLOSED';
    end if;
    if v_use.booking_id is null then
        v_tz:=public.finance_business_timezone(p_biz_id);
        if exists(select 1 from public.staff_shifts sh where sh.biz_id=p_biz_id and sh.status='closed'
            and sh.shift_date=(v_use.used_at at time zone v_tz)::date) then
            raise exception using errcode='22023',message='PACKAGE_USE_SHIFT_CLOSED';
        end if;
    end if;
    update public.client_visit_packages
       set remaining_visits=case when visits_total is null then remaining_visits+1 else least(visits_total,remaining_visits+1) end
     where id=v_use.package_id
     returning remaining_visits into v_remaining;
    update public.client_visit_package_uses
       set reverted_at=now(),reverted_by=p_actor_id,revert_reason=v_reason
     where id=v_use.id;
    if v_use.booking_id is not null then
        select subscription_applied into v_sub from public.bookings where id=v_use.booking_id;
        update public.bookings set subscription_applied=null
         where id=v_use.booking_id and subscription_applied->>'client_visit_package_id'=v_use.package_id::text;
        -- 20261227090200 (N6): the promotion given with this package visit on the other services goes with it.
        if v_sub->>'client_visit_package_id'=v_use.package_id::text and jsonb_typeof(v_sub->'promotion')='object' then
            delete from public.client_promotion_usage where booking_id=v_use.booking_id and usage_data ? 'with_package';
        end if;
        -- M1: the open line returns at once to the price before the benefit (never the prepaid visit value).
        -- S6: it stays a normal-price line; a re-debit needs the line saved again with a package chosen.
        select i.id,i.shift_id,i.service_amount,i.benefit_price,i.benefit_base into v_line
          from public.staff_shift_items i join public.staff_shifts sh on sh.id=i.shift_id
         where i.booking_id=v_use.booking_id and sh.status='open' limit 1;
        if v_line.id is not null and v_line.benefit_price is not null then
            v_restore:=coalesce(nullif(v_line.benefit_base,0),nullif((v_sub->>'base_amount')::numeric,0),
                nullif(private.booking_catalog_amount(v_use.booking_id),0),v_line.service_amount);
            update public.staff_shift_items set service_amount=v_restore,benefit_price=null,benefit_base=null,discount_amount=0,
                package_amount=0,package_requested_id=null,
                payment_method=case when payment_method='package' then 'cash' else payment_method end
             where id=v_line.id;
            perform private.recompute_open_shift_totals(v_line.shift_id);
        elsif v_line.id is not null then
            update public.staff_shift_items set package_requested_id=null where id=v_line.id and package_requested_id is not null;
        end if;
    end if;
    return jsonb_build_object('useId',v_use.id,'packageId',v_use.package_id,'remainingVisits',v_remaining,'alreadyReverted',false,
        'restoredAmount',v_restore);
end;
$function$;

-- ---------------------------------------------------------------- 9/S3: the sale
create or replace function public.sell_visit_package(p_biz_id uuid, p_actor_id uuid, p_client_id uuid, p_plan_id uuid,
    p_payment_method text default null, p_branch_id uuid default null, p_request_id uuid default null,
    p_check_price boolean default false, p_expected_price numeric default null,
    p_client_email text default null, p_client_phone text default null)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public
set lock_timeout = '5s' as $$
declare v_plan public.visit_package_plans; v_row public.client_visit_packages; v_method text; v_branch uuid;
    v_branches integer; v_tz text; v_today date; v_name text; v_digits text;
begin
    if coalesce(nullif(current_setting('role',true),'none'),session_user) not in ('service_role','postgres','supabase_admin') then
        raise exception using errcode='42501',message='FINANCE_FORBIDDEN';
    end if;
    if p_biz_id is null or p_plan_id is null or p_client_id is null then
        raise exception using errcode='22023',message='PACKAGE_SALE_INVALID';
    end if;
    if not public.finance_can_manage_business(p_actor_id,p_biz_id) then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    if p_payment_method is not null and p_payment_method not in ('cash','card','transfer') then
        raise exception using errcode='22023',message='PACKAGE_SALE_INVALID';
    end if;
    select * into v_plan from public.visit_package_plans where id=p_plan_id and biz_id=p_biz_id for share;
    if not found then raise exception using errcode='P0002',message='PACKAGE_PLAN_NOT_FOUND'; end if;
    v_method:=case when v_plan.price is null then null else coalesce(p_payment_method,'cash') end;
    -- The same request again (double click, retry after a lost answer) returns what it sold.
    if p_request_id is not null then
        select * into v_row from public.client_visit_packages where request_id=p_request_id;
        if found then
            if v_row.client_id is not distinct from p_client_id and v_row.plan_id=p_plan_id
                and (p_payment_method is null or v_row.payment_method is not distinct from v_method)
                and (p_branch_id is null or v_row.branch_id is not distinct from p_branch_id) then
                return jsonb_build_object('replayed',true,'package',to_jsonb(v_row));
            end if;
            raise exception using errcode='PT409',message='PACKAGE_SALE_REQUEST_REUSED';
        end if;
    end if;
    if not v_plan.is_active then raise exception using errcode='P0001',message='PACKAGE_PLAN_INACTIVE'; end if;
    if p_check_price and v_plan.price is distinct from p_expected_price then
        raise exception using errcode='PT409',message='PACKAGE_PRICE_CHANGED',detail=coalesce(v_plan.price::text,'');
    end if;
    -- Only a client of this business: a booking here, a package bought here, or the account whose confirmed
    -- phone / e-mail the desk found them by (the walk-in rule of 20261214090000). No name is revealed otherwise.
    v_digits:=nullif(regexp_replace(coalesce(p_client_phone,''),'\D','','g'),'');
    if not exists(select 1 from auth.users where id=p_client_id)
        or not (exists(select 1 from public.bookings b where b.biz_id=p_biz_id and b.client_id=p_client_id)
            or exists(select 1 from public.client_visit_packages c join public.visit_package_plans pl on pl.id=c.plan_id
                where pl.biz_id=p_biz_id and c.client_id=p_client_id)
            or ((nullif(btrim(p_client_email),'') is not null or v_digits is not null)
                and exists(select 1 from public.find_accounts_by_contact(p_client_email,v_digits) f where f.id=p_client_id))) then
        raise exception using errcode='P0002',message='PACKAGE_CLIENT_NOT_FOUND';
    end if;
    -- The branch of the sale (its cash): an active branch of the business, one of the plan's when it lists any.
    -- 20261227090200 (S3): without a branch (installed app builds send none) - the plan's only branch, else the
    -- business's only active branch; otherwise the seller must choose.
    select count(*) into v_branches from public.branches where biz_id=p_biz_id and is_active is true;
    if p_branch_id is not null then
        if not exists(select 1 from public.branches where id=p_branch_id and biz_id=p_biz_id and is_active is true)
            or (coalesce(array_length(v_plan.branch_ids,1),0)>0 and not (p_branch_id=any(v_plan.branch_ids))) then
            raise exception using errcode='22023',message='PACKAGE_BRANCH_INVALID';
        end if;
        v_branch:=p_branch_id;
    elsif (select count(distinct x) from unnest(coalesce(v_plan.branch_ids,'{}'::uuid[])) x)=1 then
        select b.id into v_branch from public.branches b
         where b.id=v_plan.branch_ids[array_lower(v_plan.branch_ids,1)] and b.biz_id=p_biz_id and b.is_active is true;
        if v_branch is null then raise exception using errcode='22023',message='PACKAGE_BRANCH_INVALID'; end if;
    elsif v_branches=1 then
        select id into v_branch from public.branches where biz_id=p_biz_id and is_active is true;
    elsif v_branches>1 then
        raise exception using errcode='22023',message='PACKAGE_BRANCH_REQUIRED';
    end if;
    v_tz:=public.finance_business_timezone(p_biz_id);
    v_today:=(statement_timestamp() at time zone v_tz)::date;
    select left(nullif(btrim(full_name),''),200) into v_name from public.profiles where id=p_client_id;
    insert into public.client_visit_packages(client_id,plan_id,remaining_visits,valid_until,purchased_at,visits_total,branch_id,
        client_name,sold_by,sale_price,payment_method,request_id)
    values(p_client_id,p_plan_id,v_plan.visit_count,
        -- L1: a plan of N days sold today is valid today .. today + N - 1 (valid_until is the last valid day).
        v_today+v_plan.validity_days-1,statement_timestamp(),v_plan.visit_count,v_branch,v_name,p_actor_id,v_plan.price,v_method,p_request_id)
    on conflict (request_id) where request_id is not null do nothing
    returning * into v_row;
    if v_row.id is null then
        -- A parallel request with the same key won.
        select * into v_row from public.client_visit_packages where request_id=p_request_id;
        if v_row.client_id is not distinct from p_client_id and v_row.plan_id=p_plan_id then
            return jsonb_build_object('replayed',true,'package',to_jsonb(v_row));
        end if;
        raise exception using errcode='PT409',message='PACKAGE_SALE_REQUEST_REUSED';
    end if;
    return jsonb_build_object('replayed',false,'package',to_jsonb(v_row));
end;
$$;

-- ---------------------------------------------------------------- D2/S5/N8: cancel / refund
create or replace function public.cancel_visit_package_sale(p_biz_id uuid, p_actor_id uuid, p_package_id uuid, p_reason text,
    p_request_id uuid, p_expected_refund numeric default null)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public
set lock_timeout = '5s' as $$
declare v_pkg public.client_visit_packages; v_reason text; v_used numeric; v_refund numeric; v_today date;
begin
    if coalesce(nullif(current_setting('role',true),'none'),session_user) not in ('service_role','postgres','supabase_admin') then
        raise exception using errcode='42501',message='FINANCE_FORBIDDEN';
    end if;
    if p_biz_id is null or p_package_id is null then raise exception using errcode='P0002',message='PACKAGE_NOT_FOUND'; end if;
    if not public.finance_can_manage_business(p_actor_id,p_biz_id) then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    v_reason:=btrim(coalesce(p_reason,''));
    if length(v_reason)<3 or length(v_reason)>500 or p_request_id is null then
        raise exception using errcode='22023',message='PACKAGE_CANCEL_REASON_REQUIRED';
    end if;
    select cvp.* into v_pkg from public.client_visit_packages cvp
      join public.visit_package_plans p on p.id=cvp.plan_id
     where cvp.id=p_package_id and p.biz_id=p_biz_id
     for update of cvp;
    if not found then raise exception using errcode='P0002',message='PACKAGE_NOT_FOUND'; end if;
    if v_pkg.cancelled_at is null and exists(select 1 from public.client_visit_packages where cancel_request_id=p_request_id) then
        raise exception using errcode='PT409',message='PACKAGE_CANCEL_REQUEST_REUSED';
    end if;
    if v_pkg.cancelled_at is not null then
        return jsonb_build_object('packageId',v_pkg.id,'refundAmount',v_pkg.refund_amount,
            'refundMethod',case when v_pkg.refund_amount>0 then v_pkg.payment_method end,
            'cancelledAt',v_pkg.cancelled_at,'branchId',v_pkg.branch_id,'alreadyCancelled',true);
    end if;
    -- 20261227090200 (S5): a visit the close would still pay from this package (an open shift's line, previewed with
    -- it, not debited yet) would be refunded and then charged in cash: close that shift first.
    if exists(select 1 from public.staff_shift_items i
        join public.staff_shifts sh on sh.id=i.shift_id
        join public.bookings b on b.id=i.booking_id
        where sh.status='open' and sh.biz_id=p_biz_id and b.biz_id=p_biz_id and b.client_id=v_pkg.client_id
          and not exists(select 1 from public.client_visit_package_uses u where u.booking_id=b.id and u.reverted_at is null)
          and ((b.status not in ('paid','no_show','cancelled') and i.benefit_price is not null
                  and case when v_pkg.kind='prepaid' then i.package_amount>0 or i.payment_method='package'
                      else i.discount_amount>0 end
                  and private.visit_package_pick(b.id)=v_pkg.id)
               or (b.status='paid' and i.package_requested_id=v_pkg.id and private.visit_package_retry_due(b.id)
                  and private.visit_package_pick(b.id,v_pkg.id)=v_pkg.id))) then
        raise exception using errcode='PT409',message='PACKAGE_VISIT_PENDING';
    end if;
    v_today:=(statement_timestamp() at time zone public.finance_business_timezone(p_biz_id))::date;
    if v_pkg.sale_price is null then
        v_refund:=0;
    elsif v_pkg.valid_until<v_today then
        -- N8: the unused visits of an expired package are forfeited.
        v_refund:=0;
    elsif v_pkg.kind='prepaid' then
        select coalesce(sum(u.visit_amount),0) into v_used from public.client_visit_package_uses u
         where u.client_visit_package_id=v_pkg.id and u.reverted_at is null;
        v_refund:=greatest(0,v_pkg.sale_price-v_used);
    else
        v_refund:=greatest(0,least(v_pkg.sale_price,round(v_pkg.sale_price*v_pkg.remaining_visits/greatest(coalesce(v_pkg.visits_total,1),1),2)));
    end if;
    if p_expected_refund is not null and p_expected_refund is distinct from v_refund then
        raise exception using errcode='PT409',message='PACKAGE_REFUND_CHANGED',detail=v_refund::text;
    end if;
    update public.client_visit_packages
       set cancelled_at=now(),cancelled_by=p_actor_id,cancel_reason=v_reason,refund_amount=v_refund,
           cancel_request_id=p_request_id,remaining_visits=0
     where id=v_pkg.id
     returning * into v_pkg;
    return jsonb_build_object('packageId',v_pkg.id,'refundAmount',v_refund,
        'refundMethod',case when v_refund>0 then v_pkg.payment_method end,
        'cancelledAt',v_pkg.cancelled_at,'branchId',v_pkg.branch_id,'alreadyCancelled',false);
end;
$$;

-- ---------------------------------------------------------------- save and close (S6 parts only)
CREATE OR REPLACE FUNCTION public.save_staff_shift_command_internal_v1(p_staff_id uuid, p_biz_id uuid, p_shift_date date, p_items jsonb, p_actor_id uuid DEFAULT NULL::uuid, p_allow_create boolean DEFAULT false, p_expected_revision bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_actor uuid; v_staff record; v_shift public.staff_shifts%rowtype;
    v_item jsonb; v_items jsonb:='[]'; v_id uuid; v_booking_id uuid; v_booking record;
    v_amount numeric; v_consumables numeric; v_tip numeric; v_method text; v_total numeric; v_total_consumables numeric;
    v_total_discount numeric; v_total_tips numeric;
    v_pm numeric; v_ps numeric; v_sum numeric; v_master numeric; v_name text; v_service text;
    v_ids uuid[]:='{}'; v_booking_ids uuid[]:='{}'; v_position integer:=0; v_existing_count integer; v_written integer;
    v_prices jsonb:='{}'; v_price numeric; v_discounts jsonb:='{}'; v_packages jsonb:='{}'; v_prepaid boolean;
    v_pending uuid[]:='{}'; v_settled boolean;
    -- 20261226090400 (R4): the amount each booking line is being saved with, as the promotion base, and the
    -- amounts the master typed anew (not the echo of a saved benefit price).
    v_bases jsonb:='{}'; v_typed jsonb:='{}'; v_existing record; v_promo jsonb; v_new_final numeric;
    -- 20261227090000: per booking the benefit facts of its line (final, discount, package part, base, package only).
    v_lines jsonb:='{}'; v_line jsonb;
    -- 20261227090200 (S6): per booking the package chosen for a re-debit after a revert (shift item "packageId").
    v_requested jsonb:='{}'; v_req uuid;
begin
    v_actor:=case when auth.role()='service_role' then p_actor_id else auth.uid() end;
    if v_actor is null then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    perform public.assert_finance_access(p_biz_id,p_staff_id,p_actor_id);
    if p_shift_date is null or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items)>1000 then
        raise exception using errcode='22023',message='SHIFT_ITEMS_INVALID';
    end if;
    -- The same lock order is used by close: staff, shift, sorted bookings, package.
    select * into v_staff from public.staff where id=p_staff_id and biz_id=p_biz_id for update;
    if not found then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    select * into v_shift from public.staff_shifts where staff_id=p_staff_id and shift_date=p_shift_date for update;
    if not found then
        if not p_allow_create or not public.finance_can_manage_business(v_actor,p_biz_id) then
            raise exception using errcode='22023',message='SHIFT_NOT_OPEN';
        end if;
        insert into public.staff_shifts(staff_id,biz_id,branch_id,shift_date,status,opened_at)
        values(p_staff_id,p_biz_id,v_staff.branch_id,p_shift_date,'open',now())
        on conflict(staff_id,shift_date) do nothing;
        select * into v_shift from public.staff_shifts where staff_id=p_staff_id and shift_date=p_shift_date for update;
    end if;
    if v_shift.biz_id is distinct from p_biz_id then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    if v_shift.status<>'open' then raise exception using errcode='PT409',message='SHIFT_CLOSED'; end if;
    if p_expected_revision is not null and v_shift.ledger_revision<>p_expected_revision then
        raise exception using errcode='PT409',message='SHIFT_STALE';
    end if;

    -- Validate all supplied identities and amounts before any booking/ledger mutation.
    for v_item in select value from jsonb_array_elements(p_items) loop
        if jsonb_typeof(v_item)<>'object' then raise exception using errcode='22023',message='SHIFT_ITEMS_INVALID'; end if;
        v_id:=coalesce(nullif(v_item->>'id','')::uuid,nullif(v_item->>'clientId','')::uuid,gen_random_uuid());
        if v_id=any(v_ids) then raise exception using errcode='22023',message='SHIFT_ITEM_DUPLICATE'; end if;
        v_ids:=array_append(v_ids,v_id);
        if exists(select 1 from public.staff_shift_items where id=v_id and shift_id<>v_shift.id)
            or (nullif(v_item->>'id','') is not null and not exists(select 1 from public.staff_shift_items where id=v_id and shift_id=v_shift.id)) then
            raise exception using errcode='42501',message='SHIFT_ITEM_SCOPE';
        end if;
        v_booking_id:=nullif(v_item->>'bookingId','')::uuid;
        if v_booking_id is not null then
            if v_booking_id=any(v_booking_ids) then raise exception using errcode='22023',message='SHIFT_BOOKING_DUPLICATE'; end if;
            v_booking_ids:=array_append(v_booking_ids,v_booking_id);
        end if;
        v_amount:=coalesce((v_item->>'serviceAmount')::numeric,0);
        v_consumables:=coalesce((v_item->>'consumablesAmount')::numeric,0);
        -- A client that does not know the wave 2a fields (an older app) keeps what the row already has.
        v_tip:=case when v_item ? 'tipAmount' then coalesce((v_item->>'tipAmount')::numeric,0)
            else coalesce((select tip_amount from public.staff_shift_items where id=v_id and shift_id=v_shift.id),0) end;
        v_method:=case when v_item ? 'paymentMethod' then coalesce(nullif(v_item->>'paymentMethod',''),'cash')
            else coalesce((select payment_method from public.staff_shift_items where id=v_id and shift_id=v_shift.id),'cash') end;
        v_name:=nullif(btrim(v_item->>'clientName'),''); v_service:=nullif(btrim(v_item->>'serviceName'),'');
        if v_amount::text in ('NaN','Infinity','-Infinity') or v_consumables::text in ('NaN','Infinity','-Infinity')
            or v_tip::text in ('NaN','Infinity','-Infinity')
            or v_amount<0 or v_consumables<0 or v_tip<0 or v_amount>100000000 or v_consumables>100000000 or v_tip>100000000
            or v_method not in ('cash','card','transfer','package')
            or length(v_name)>200 or length(v_service)>200 then raise exception using errcode='22023',message='SHIFT_ITEMS_INVALID'; end if;
        if v_booking_id is not null then
            select benefit_price,discount_amount,benefit_base into v_existing from public.staff_shift_items where id=v_id and shift_id=v_shift.id;
            if v_existing.benefit_price is not null and v_amount=v_existing.benefit_price then
                -- 20261227090000: the base the benefit was priced on (a prepaid line's price is not its base).
                v_bases:=v_bases||jsonb_build_object(v_booking_id::text,
                    coalesce(v_existing.benefit_base,v_existing.benefit_price+coalesce(v_existing.discount_amount,0)));
            elsif v_amount>0 then
                v_bases:=v_bases||jsonb_build_object(v_booking_id::text,v_amount);
                v_typed:=v_typed||jsonb_build_object(v_booking_id::text,v_amount);
            else
                v_bases:=v_bases||jsonb_build_object(v_booking_id::text,null);
            end if;
            -- S6: "packageId" chooses the package of a re-debit (a package of this business); absent keeps the saved choice.
            if v_item ? 'packageId' then
                if nullif(v_item->>'packageId','') is not null
                    and (v_item->>'packageId')!~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
                    raise exception using errcode='22023',message='SHIFT_ITEMS_INVALID';
                end if;
                v_req:=nullif(v_item->>'packageId','')::uuid;
            else
                v_req:=(select package_requested_id from public.staff_shift_items where id=v_id and shift_id=v_shift.id);
            end if;
            if v_req is not null and not exists(select 1 from public.client_visit_packages c
                join public.visit_package_plans pl on pl.id=c.plan_id where c.id=v_req and pl.biz_id=p_biz_id) then
                raise exception using errcode='22023',message='SHIFT_ITEMS_INVALID';
            end if;
            if v_req is not null then v_requested:=v_requested||jsonb_build_object(v_booking_id::text,v_req); end if;
        end if;
        if v_amount>0 or v_consumables>0 or v_tip>0 or v_booking_id is not null or v_name is not null
            or exists(select 1 from public.staff_shift_items where id=v_id and shift_id=v_shift.id) then
            v_items:=v_items||jsonb_build_array(jsonb_build_object('id',v_id,'booking_id',v_booking_id,
                'client_name',v_name,'service_name',v_service,'service_amount',v_amount,'consumables_amount',v_consumables,
                'tip_amount',v_tip,'payment_method',v_method,
                'package_requested_id',case when v_booking_id is not null then v_requested->>(v_booking_id::text) end,
                'created_at',now()+v_position*interval '1 millisecond'));
        end if;
        v_position:=v_position+1;
    end loop;
    -- A saved row linked to a booking stays, with the same booking (FINANCE_RULES «Закрытие смены»).
    if exists(select 1 from public.staff_shift_items s where s.shift_id=v_shift.id and s.booking_id is not null
        and not exists(select 1 from jsonb_array_elements(v_items) i
            where (i->>'id')::uuid=s.id and nullif(i->>'booking_id','')::uuid is not distinct from s.booking_id)) then
        raise exception using errcode='22023',message='SHIFT_BOOKING_ROW_LOCKED';
    end if;
    for v_booking_id in select unnest(v_booking_ids) order by 1 loop
        select * into v_booking from public.bookings where id=v_booking_id for update;
        if not found or v_booking.biz_id is distinct from p_biz_id or v_booking.staff_id is distinct from p_staff_id
            or (v_booking.start_at at time zone public.finance_business_timezone(p_biz_id))::date is distinct from p_shift_date then
            raise exception using errcode='42501',message='SHIFT_BOOKING_SCOPE';
        end if;
        if v_booking.status='cancelled' then raise exception using errcode='22023',message='SHIFT_BOOKING_CANCELLED'; end if;
    end loop;
    select count(*) into v_existing_count from public.staff_shift_items where shift_id=v_shift.id;
    if v_existing_count>10 and jsonb_array_length(v_items)=0 then
        raise exception using errcode='22023',message='SHIFT_CLEAR_REQUIRES_REVIEW';
    end if;
    -- Save never settles a booking (20261215090000): the price the close will charge is the benefit price
    -- of an already settled booking, otherwise the result of settling it in a subtransaction that is
    -- always rolled back. The benefit (catalog - price) is the row's discount; only a prepaid package
    -- visit makes the row's payment method "package" (20261220090000: a discount card keeps the
    -- client's method).
    for v_booking_id in select unnest(v_booking_ids) order by 1 loop
        select * into v_booking from public.bookings where id=v_booking_id;
        -- R4: a settled promotion follows a new amount the master typed on the open shift; never the catalog.
        if v_booking.subscription_applied is null and v_booking.promotion_applied is not null and v_typed ? (v_booking_id::text)
            and (v_typed->>(v_booking_id::text))::numeric is distinct from (v_booking.promotion_applied->>'final_amount')::numeric then
            v_amount:=(v_typed->>(v_booking_id::text))::numeric;
            v_new_final:=case when v_booking.promotion_applied->>'promotion_type'='free_after_n_visits' then 0
                else round(v_amount*(100-least(greatest(coalesce((v_booking.promotion_applied->>'discount_percent')::numeric,0),0),100))/100,2) end;
            v_promo:=v_booking.promotion_applied||jsonb_build_object('original_amount',v_amount,'final_amount',v_new_final,
                'discount_amount',v_amount-v_new_final);
            update public.bookings set promotion_applied=v_promo where id=v_booking_id returning * into v_booking;
            update public.client_promotion_usage set usage_data=coalesce(usage_data,'{}'::jsonb)
                ||jsonb_build_object('original_amount',v_amount,'final_amount',v_new_final,'rebased_at',now())
             where booking_id=v_booking_id;
        -- 20261227090000 (M4): a settled package benefit follows a new amount the master typed, as R4 does.
        elsif v_booking.subscription_applied is not null and v_typed ? (v_booking_id::text)
            and (v_typed->>(v_booking_id::text))::numeric is distinct from (v_booking.subscription_applied->>'final_amount')::numeric then
            perform private.rebase_visit_package_benefit(v_booking_id,(v_typed->>(v_booking_id::text))::numeric);
            select * into v_booking from public.bookings where id=v_booking_id;
        end if;
        -- A prepaid visit: discount 0, its value is the line's package part; a card: base - price; a promotion:
        -- original - final (R4, P13).
        v_line:=private.booking_line_benefit(v_booking_id);
        if v_line is not null then
            v_lines:=v_lines||jsonb_build_object(v_booking_id::text,v_line);
        elsif v_booking.status not in ('paid','no_show')
            or (v_requested ? (v_booking_id::text) and private.visit_package_retry_due(v_booking_id)) then
            -- M2/S6 (20261227090200): a paid booking whose wrong package visit was reverted is settled again only
            -- from the package chosen on its line; without a choice it stays at the normal price.
            v_pending:=array_append(v_pending,v_booking_id);
        end if;
    end loop;
    -- 20261220090000: every unsettled booking of the ledger is settled in ONE subtransaction, in the
    -- close's order (booking id), and rolled back once: a booking sees the package visits and promotion
    -- uses the bookings before it take, exactly as the close will. A booking whose settlement fails keeps
    -- the entered amount (the close, which settles for real, reports it); a race on a package or a lock
    -- wait is retryable and fails the save.
    if cardinality(v_pending)>0 then
        begin
            -- Rolled back with this subtransaction (R4): the promotion is priced on the amounts being saved.
            perform set_config('kezek.promotion_base',v_bases::text,true);
            foreach v_booking_id in array v_pending loop
                v_settled:=true;
                begin
                    if exists(select 1 from public.bookings where id=v_booking_id and status='paid') then
                        perform private.reapply_visit_package(v_booking_id,(v_requested->>(v_booking_id::text))::uuid);
                    else
                        perform public.update_booking_status_with_promotion(v_booking_id,'paid');
                    end if;
                exception when others then
                    if sqlstate in ('PT409','40001','40P01','55P03','57014') then raise; end if;
                    v_settled:=false;
                end;
                if v_settled then
                    v_line:=private.booking_line_benefit(v_booking_id);
                    if v_line is not null then v_lines:=v_lines||jsonb_build_object(v_booking_id::text,v_line); end if;
                end if;
            end loop;
            raise exception using errcode='P0001',message='SHIFT_PRICE_PREVIEW_ROLLBACK';
        exception when others then
            if sqlerrm<>'SHIFT_PRICE_PREVIEW_ROLLBACK' then raise; end if;
        end;
    end if;

    delete from public.staff_shift_items s where s.shift_id=v_shift.id
        and not exists(select 1 from jsonb_array_elements(v_items) i where (i->>'id')::uuid=s.id);
    -- A row whose benefit no longer applies but still carries the benefit price the client echoed back
    -- returns to the price before the benefit (20261227090000, M1: the base it was priced on - the typed
    -- amount or the catalog - never a prepaid visit's value), else the booking's catalog price.
    -- A prepaid visit is the row's package part (package_amount); the row is "package" only when the package
    -- covers all of it, otherwise it keeps the client's method for the other services (H1).
    insert into public.staff_shift_items(id,shift_id,client_name,service_name,service_amount,consumables_amount,booking_id,created_at,
        benefit_price,tip_amount,payment_method,discount_amount,package_amount,benefit_base,package_requested_id)
    select i.id,v_shift.id,i.client_name,i.service_name,
        case when v_lines ? (i.booking_id::text) then (v_lines->(i.booking_id::text)->>'final')::numeric
            when e.benefit_price is not null and e.booking_id is not null and i.service_amount=e.benefit_price
                then coalesce(nullif(e.benefit_base,0),
                    case when e.payment_method<>'package' and coalesce(e.package_amount,0)=0 then nullif(e.benefit_price+coalesce(e.discount_amount,0),0) end,
                    nullif(private.booking_catalog_amount(e.booking_id),0),i.service_amount)
            else i.service_amount end,
        i.consumables_amount,i.booking_id,i.created_at,(v_lines->(i.booking_id::text)->>'final')::numeric,
        i.tip_amount,
        case when coalesce((v_lines->(i.booking_id::text)->>'package_only')::boolean,false) then 'package'
            when i.payment_method='package' then 'cash' else i.payment_method end,
        coalesce((v_lines->(i.booking_id::text)->>'discount')::numeric,0),
        coalesce((v_lines->(i.booking_id::text)->>'package_amount')::numeric,0),
        (v_lines->(i.booking_id::text)->>'base')::numeric,
        i.package_requested_id
    from jsonb_to_recordset(v_items) as i(id uuid,client_name text,service_name text,service_amount numeric,consumables_amount numeric,
        booking_id uuid,created_at timestamptz,tip_amount numeric,payment_method text,package_requested_id uuid)
    left join public.staff_shift_items e on e.id=i.id and e.shift_id=v_shift.id
    on conflict(id) do update set client_name=excluded.client_name,service_name=excluded.service_name,
        service_amount=excluded.service_amount,consumables_amount=excluded.consumables_amount,booking_id=excluded.booking_id,
        benefit_price=excluded.benefit_price,tip_amount=excluded.tip_amount,payment_method=excluded.payment_method,
        discount_amount=excluded.discount_amount,package_amount=excluded.package_amount,benefit_base=excluded.benefit_base,
        package_requested_id=excluded.package_requested_id
    where public.staff_shift_items.shift_id=v_shift.id;
    get diagnostics v_written=row_count;
    if v_written<>jsonb_array_length(v_items) then raise exception using errcode='42501',message='SHIFT_ITEM_SCOPE'; end if;

    select coalesce(sum(service_amount),0),coalesce(sum(consumables_amount),0),coalesce(sum(discount_amount),0),coalesce(sum(tip_amount),0)
        into v_total,v_total_consumables,v_total_discount,v_total_tips
        from public.staff_shift_items where shift_id=v_shift.id;
    -- Terms frozen at open (or the split a reopened shift was closed with); the staff card may have changed since.
    if private.shift_uses_own_terms(v_shift) then
        v_pm:=coalesce(v_shift.percent_master,60); v_ps:=coalesce(v_shift.percent_salon,40);
    else
        v_pm:=coalesce(v_staff.percent_master,60); v_ps:=coalesce(v_staff.percent_salon,40);
    end if;
    if v_pm<0 or v_pm::text in ('NaN','Infinity','-Infinity') then v_pm:=60; end if;
    if v_ps<0 or v_ps::text in ('NaN','Infinity','-Infinity') then v_ps:=40; end if;
    v_sum:=case when v_pm+v_ps=0 then 100 else v_pm+v_ps end;
    -- The master's percent is taken from the price before the discount (the salon pays for promotions).
    v_master:=round((v_total+v_total_discount)*v_pm/v_sum);
    update public.staff_shifts set total_amount=v_total,consumables_amount=v_total_consumables,
        discount_amount=v_total_discount,tips_amount=v_total_tips,
        percent_master=v_pm*100/v_sum,percent_salon=v_ps*100/v_sum,
        master_share=v_master,salon_share=v_total-v_master+v_total_consumables
        where id=v_shift.id returning * into v_shift;
    return jsonb_build_object('ok',true,'shift_id',v_shift.id,'revision',v_shift.ledger_revision);
end;
$function$;

CREATE OR REPLACE FUNCTION public.close_staff_shift_command(p_shift_id uuid, p_actor_id uuid, p_expected_revision bigint, p_expected_settings jsonb, p_calculation jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET statement_timeout TO '10s'
 SET lock_timeout TO '2s'
AS $function$
declare v_shift public.staff_shifts%rowtype; v_staff record; v_booking record; v_result jsonb; v_total numeric; v_consumables numeric;
    v_discount numeric; v_settings jsonb; v_closed jsonb;
begin
    -- Only the trusted backend may submit a result computed by core-domain.
    if auth.role() is distinct from 'service_role' then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    select s.* into v_staff from public.staff s join public.staff_shifts sh on sh.staff_id=s.id where sh.id=p_shift_id for update of s;
    select * into v_shift from public.staff_shifts where id=p_shift_id for update;
    if not found then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    perform public.assert_finance_access(v_shift.biz_id,v_shift.staff_id,p_actor_id);
    if v_shift.status='closed' then return jsonb_build_object('ok',true,'action','already_closed','shift',to_jsonb(v_shift)); end if;
    if v_shift.status<>'open' then raise exception using errcode='PT409',message='SHIFT_CLOSED'; end if;
    if p_expected_revision is null or v_shift.ledger_revision<>p_expected_revision then
        raise exception using errcode='PT409',message='SHIFT_STALE';
    end if;
    -- The settings the close snapshot reported (read_staff_shift_close_snapshot): terms frozen at open
    -- (or the split a reopened shift was closed with), otherwise the staff card.
    if private.shift_uses_own_terms(v_shift) then
        v_settings:=jsonb_build_object('percent_master',round(v_shift.percent_master,6),'percent_salon',round(v_shift.percent_salon,6),
            'hourly_rate',v_shift.hourly_rate);
    else
        v_settings:=jsonb_build_object('percent_master',v_staff.percent_master,'percent_salon',v_staff.percent_salon,'hourly_rate',v_staff.hourly_rate);
    end if;
    if v_settings is distinct from p_expected_settings then raise exception using errcode='PT409',message='SHIFT_SETTINGS_CHANGED'; end if;
    if jsonb_typeof(p_calculation) is distinct from 'object' then raise exception using errcode='22023',message='SHIFT_CALCULATION_INVALID'; end if;
    if (p_calculation->>'closedAt')::timestamptz < (v_shift.shift_date::timestamp at time zone public.finance_business_timezone(v_shift.biz_id))
        or (p_calculation->>'closedAt')::timestamptz > ((v_shift.shift_date+1)::timestamp at time zone public.finance_business_timezone(v_shift.biz_id))
        or (v_shift.opened_at is not null and (v_shift.opened_at < (v_shift.shift_date::timestamp at time zone public.finance_business_timezone(v_shift.biz_id))
            or v_shift.opened_at > (p_calculation->>'closedAt')::timestamptz)) then
        raise exception using errcode='22023',message='SHIFT_TIME_OUTSIDE_LOCAL_DAY';
    end if;
    if exists(select 1 from public.staff_shift_items where shift_id=p_shift_id) then
        select sum(service_amount),sum(consumables_amount),sum(discount_amount) into v_total,v_consumables,v_discount
            from public.staff_shift_items where shift_id=p_shift_id;
        if v_total is distinct from (p_calculation->>'totalAmount')::numeric or v_consumables is distinct from (p_calculation->>'totalConsumables')::numeric
            -- The master's share is computed from turnover + discount (20261216090000): a calculation that
            -- carries the discount must have seen the saved one.
            or (p_calculation ? 'totalDiscount' and v_discount is distinct from (p_calculation->>'totalDiscount')::numeric) then
            raise exception using errcode='PT409',message='SHIFT_STALE';
        end if;
    end if;
    -- Validate every persisted relationship under the same transaction before finalizing.
    if exists(select 1 from public.staff_shift_items i left join public.bookings b on b.id=i.booking_id
        where i.shift_id=p_shift_id and i.booking_id is not null and (b.id is null or b.biz_id<>v_shift.biz_id
            or b.staff_id<>v_shift.staff_id or (b.start_at at time zone public.finance_business_timezone(v_shift.biz_id))::date<>v_shift.shift_date)) then
        raise exception using errcode='42501',message='SHIFT_BOOKING_SCOPE';
    end if;
    for v_booking in select b.* from public.bookings b where (b.biz_id=v_shift.biz_id and b.staff_id=v_shift.staff_id
        and (b.start_at at time zone public.finance_business_timezone(v_shift.biz_id))::date=v_shift.shift_date)
        or exists(select 1 from public.staff_shift_items i where i.shift_id=p_shift_id and i.booking_id=b.id)
        order by b.id for update loop
        if p_actor_id is null and v_booking.status in ('paid','confirmed')
            and not exists(select 1 from public.staff_shift_items where shift_id=p_shift_id) then
            raise exception using errcode='PT409',message='SHIFT_NEEDS_REVIEW';
        end if;
        if exists(select 1 from public.staff_shift_items where shift_id=p_shift_id and booking_id=v_booking.id) then
            if v_booking.status='cancelled' then raise exception using errcode='22023',message='SHIFT_BOOKING_CANCELLED'; end if;
            if v_booking.biz_id is distinct from v_shift.biz_id or v_booking.staff_id is distinct from v_shift.staff_id
                or (v_booking.start_at at time zone public.finance_business_timezone(v_shift.biz_id))::date is distinct from v_shift.shift_date then
                raise exception using errcode='42501',message='SHIFT_BOOKING_SCOPE';
            end if;
            if v_booking.status not in ('paid','no_show') then perform public.update_booking_status_with_promotion(v_booking.id,'paid');
            -- M2/S6 (20261227090200): a paid booking whose wrong package visit was reverted is settled again only from
            -- the package chosen on its line (the save previewed it); without a choice it stays at the normal price.
            elsif private.visit_package_retry_due(v_booking.id) then
                perform private.reapply_visit_package(v_booking.id,(select i.package_requested_id from public.staff_shift_items i
                    where i.shift_id=p_shift_id and i.booking_id=v_booking.id limit 1));
            end if;
        elsif v_booking.status='hold' then
            perform public.update_booking_status_no_check(v_booking.id,'no_show');
        end if;
    end loop;
    -- The settlement must give the price the rows show: a benefit the save did not see, or a previewed
    -- benefit that no longer applies (benefit_price, 20261215090000), stops the close.
    if exists(select 1 from public.staff_shift_items i join public.bookings b on b.id=i.booking_id where i.shift_id=p_shift_id
        and ((coalesce(b.subscription_applied,b.promotion_applied)->>'final_amount' is not null
            and i.service_amount is distinct from (coalesce(b.subscription_applied,b.promotion_applied)->>'final_amount')::numeric)
          or (i.benefit_price is not null
            and i.benefit_price is distinct from (coalesce(b.subscription_applied,b.promotion_applied)->>'final_amount')::numeric))) then
        raise exception using errcode='PT409',message='SHIFT_PRICING_CHANGED';
    end if;
    v_result:=public.close_staff_shift_safe(p_shift_id,
        (p_calculation->>'totalAmount')::numeric,(p_calculation->>'totalConsumables')::numeric,
        (p_calculation->>'normalizedPercentMaster')::numeric,(p_calculation->>'normalizedPercentSalon')::numeric,
        (p_calculation->>'finalMasterShare')::numeric,(p_calculation->>'finalSalonShare')::numeric,
        (p_calculation->>'hoursWorked')::numeric,(p_calculation->>'hourlyRate')::numeric,
        (p_calculation->>'guaranteedAmount')::numeric,(p_calculation->>'topupAmount')::numeric,
        (p_calculation->>'closedAt')::timestamptz);
    -- The legacy function catches SQL exceptions. Re-raise so earlier attendance/package writes roll back too.
    if v_result->>'ok' is distinct from 'true' then raise exception using errcode='P0001',message='SHIFT_CLOSE_FAILED'; end if;
    -- The forgotten-shift cron closes without an actor: the owner and the master see «проверьте часы».
    update public.staff_shifts sh set auto_closed=(p_actor_id is null) where sh.id=p_shift_id and sh.auto_closed is distinct from (p_actor_id is null)
        returning to_jsonb(sh.*) into v_closed;
    if v_closed is not null then v_result:=v_result||jsonb_build_object('shift',v_closed); end if;
    return v_result;
end;
$function$;

-- ---------------------------------------------------------------- reports: the use of a cancelled package (S4)
CREATE OR REPLACE FUNCTION public.read_visit_package_finance(p_biz_id uuid, p_actor_id uuid, p_date_from date, p_date_to date, p_branch_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_result jsonb; v_tz text; v_as_of date;
begin
    if coalesce(nullif(current_setting('role',true),'none'),session_user) not in ('service_role','postgres','supabase_admin') then
        raise exception using errcode='42501',message='FINANCE_FORBIDDEN';
    end if;
    if p_biz_id is null or p_date_from is null or p_date_to is null or p_date_to-p_date_from not between 0 and 365 then
        raise exception using errcode='22023',message='REPORT_SCOPE_OR_RANGE_INVALID';
    end if;
    if not public.finance_can_manage_business(p_actor_id,p_biz_id) then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    if p_branch_id is not null and not exists(select 1 from public.branches where id=p_branch_id and biz_id=p_biz_id) then
        raise exception using errcode='42501',message='REPORT_SCOPE_INVALID';
    end if;
    v_tz:=public.finance_business_timezone(p_biz_id);
    -- 20261220090100: the advance is the state at the end of the period (not later than today).
    v_as_of:=least(p_date_to,(statement_timestamp() at time zone v_tz)::date);
    with pk as materialized (
        select cvp.id,cvp.client_id,cvp.client_name,cvp.sale_price,cvp.payment_method,cvp.branch_id,cvp.visits_total,
            cvp.remaining_visits,cvp.valid_until,cvp.purchased_at,cvp.sold_by,coalesce(cvp.plan_name_ru,p.name_ru) as plan_name,
            cvp.cancelled_at,cvp.cancelled_by,cvp.cancel_reason,cvp.refund_amount
        from public.client_visit_packages cvp join public.visit_package_plans p on p.id=cvp.plan_id
        where p.biz_id=p_biz_id and (p_branch_id is null or cvp.branch_id=p_branch_id)
    ), sales as (
        select pk.* from pk where pk.sale_price is not null and (pk.purchased_at at time zone v_tz)::date between p_date_from and p_date_to
    ), refunds as (
        -- D2: cancelled sales, on the cancel's business day.
        select pk.* from pk where pk.sale_price is not null and pk.cancelled_at is not null
            and (pk.cancelled_at at time zone v_tz)::date between p_date_from and p_date_to
    ), balance as (
        -- Visits debited by the as-of day and not reverted by then.
        select pk.id,pk.valid_until,pk.visits_total,
            greatest(0,pk.sale_price-coalesce(sum(u.visit_amount),0)) as left_amount,
            count(u.id) as used_visits
        from pk left join public.client_visit_package_uses u on u.client_visit_package_id=pk.id
            and (u.used_at at time zone v_tz)::date<=v_as_of
            and (u.reverted_at is null or (u.reverted_at at time zone v_tz)::date>v_as_of)
        where pk.sale_price is not null and (pk.purchased_at at time zone v_tz)::date<=v_as_of
            -- A sale cancelled by the as-of day was refunded: no advance is owed for it any more.
            and (pk.cancelled_at is null or (pk.cancelled_at at time zone v_tz)::date>v_as_of)
        group by pk.id,pk.valid_until,pk.visits_total,pk.sale_price
    ), open_balance as (
        select * from balance where used_visits<coalesce(visits_total,used_visits+1)
    ), period_uses as (
        select u.id,u.client_visit_package_id as package_id,u.booking_id,u.used_at,u.visit_amount,u.reverted_at,u.revert_reason,
            u.reverted_by,pk.client_id,pk.client_name,pk.plan_name,pk.sale_price is not null as prepaid,
            pk.cancelled_at as package_cancelled_at
        from public.client_visit_package_uses u join pk on pk.id=u.client_visit_package_id
        where (u.used_at at time zone v_tz)::date between p_date_from and p_date_to
        order by u.used_at desc,u.id limit 500
    )
    select jsonb_build_object('dateFrom',p_date_from,'dateTo',p_date_to,'branchId',p_branch_id,'asOf',v_as_of,
        'sales',jsonb_build_object(
            'count',(select count(*) from sales),
            'total',coalesce((select sum(sale_price) from sales),0),
            'cash',coalesce((select sum(sale_price) from sales where payment_method='cash'),0),
            'card',coalesce((select sum(sale_price) from sales where payment_method='card'),0),
            'transfer',coalesce((select sum(sale_price) from sales where payment_method='transfer'),0)),
        'refunds',jsonb_build_object(
            'count',(select count(*) from refunds),
            'total',coalesce((select sum(refund_amount) from refunds),0),
            'cash',coalesce((select sum(refund_amount) from refunds where payment_method='cash'),0),
            'card',coalesce((select sum(refund_amount) from refunds where payment_method='card'),0),
            'transfer',coalesce((select sum(refund_amount) from refunds where payment_method='transfer'),0)),
        'advanceRemaining',coalesce((select sum(left_amount) from open_balance where valid_until>=v_as_of),0),
        'advancePackages',(select count(*) from open_balance where valid_until>=v_as_of),
        'expiredUnused',coalesce((select sum(left_amount) from open_balance where valid_until<v_as_of),0),
        'salesList',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'soldAt',s.purchased_at,
                'clientName',coalesce(nullif(btrim(pr.full_name),''),s.client_name),'planName',s.plan_name,
                'salePrice',s.sale_price,'paymentMethod',s.payment_method,'branchId',s.branch_id,
                'visitsTotal',s.visits_total,'remainingVisits',s.remaining_visits,'validUntil',s.valid_until,
                'soldByName',sb.full_name,'cancelledAt',s.cancelled_at,'refundAmount',s.refund_amount) order by s.purchased_at desc,s.id)
            from (select * from sales order by purchased_at desc,id limit 500) s
            left join public.profiles pr on pr.id=s.client_id
            left join public.profiles sb on sb.id=s.sold_by),'[]'::jsonb),
        'refundsList',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'cancelledAt',r.cancelled_at,'soldAt',r.purchased_at,
                'clientName',coalesce(nullif(btrim(pr.full_name),''),r.client_name),'planName',r.plan_name,
                'salePrice',r.sale_price,'refundAmount',r.refund_amount,'paymentMethod',r.payment_method,'branchId',r.branch_id,
                'reason',r.cancel_reason,'cancelledByName',cb.full_name) order by r.cancelled_at desc,r.id)
            from (select * from refunds order by cancelled_at desc,id limit 500) r
            left join public.profiles pr on pr.id=r.client_id
            left join public.profiles cb on cb.id=r.cancelled_by),'[]'::jsonb),
        'uses',coalesce((select jsonb_agg(jsonb_build_object('id',u.id,'packageId',u.package_id,'bookingId',u.booking_id,
                'usedAt',u.used_at,'clientName',coalesce(nullif(btrim(pr.full_name),''),u.client_name),'planName',u.plan_name,
                'visitAmount',u.visit_amount,'prepaid',u.prepaid,'revertedAt',u.reverted_at,'revertReason',u.revert_reason,
                'revertedByName',rb.full_name,
                -- 20261227090200 (S4): a use of a cancelled package cannot be reverted (PACKAGE_CANCELLED).
                'packageCancelled',u.package_cancelled_at is not null,'packageCancelledAt',u.package_cancelled_at) order by u.used_at desc,u.id)
            from period_uses u
            left join public.profiles pr on pr.id=u.client_id
            left join public.profiles rb on rb.id=u.reverted_by),'[]'::jsonb))
    into v_result;
    return v_result;
end;
$function$;

commit;

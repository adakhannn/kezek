-- Branch promotions («акции») fix pack (owner «Да, исправляй всё», 10 Dec 2026; lead decisions R1-R7).
--
-- R1. Only free_after_n_visits and first_visit_discount apply. birthday_discount, referral_free and
--     referral_discount_50 stay in the enum (old rows, old builds) but are never applied, never readable by
--     clients (public policy) and refused by the API.
-- R2. Params by type: free_after_n_visits needs an integer visit_count 2..1000, first_visit_discount an
--     integer discount_percent 1..100 (CHECK branch_promotions_params_by_type_check, NOT VALID first, then
--     validated when every row passes). Settlement never casts a bad value: a promotion with bad params simply
--     does not apply (private.promotion_int_param), so a bad row can no longer block attendance or a shift close.
-- R3. Counting. N-th visit: paid bookings of the client in the branch other than this one that start earlier
--     (ties at the same start_at by booking id), whatever their end time. First visit: the client's first paid
--     visit to the BUSINESS (any branch) and no first-visit usage on another booking of the business. A
--     transaction advisory lock per (client, business) serializes every promotion decision of a client, and a
--     promotion already used on another booking with the same start_at is not given twice (two parallel
--     bookings, two masters closing at the same moment). Phone-only bookings (client_id null) never count.
-- R4. Price base: the amount recorded for the visit - the master's line amount when the shift has one (the
--     save previews with the amounts being saved), otherwise the booking's catalog price (range -> midpoint).
--     A promotion never raises or replaces a typed amount with the catalog; a settled promotion is re-based
--     when the master types a new amount on the open shift. The ledger discount is original - final of the
--     snapshot (P13), and the master's share keeps using turnover + discount (the salon pays the discount).
-- R5. A prepaid package (sold at a price) goes first. A discount card (a plan without a price) and a promotion:
--     the larger benefit for this visit wins; the other one is not consumed.
-- R6. branch_promotions.deactivated_at: set when is_active becomes false, cleared when it becomes true. A
--     promotion applies to a visit when it is active, or was switched off after the visit started. Public read
--     (anon/authenticated): supported types, active, valid on the business-local date, bookable business and
--     active branch (public.branch_promotion_is_public).
-- R7. public.revert_promotion_use(biz, actor, booking, reason): service-only undo of a wrongly applied
--     promotion by a manager of the business. Restores the line price, removes the usage row (kept in
--     public.promotion_use_reverts with the reason), recomputes the open shift; refuses a closed shift.
--
-- Rollback (functions are CREATE OR REPLACE; re-run the previous definitions):
--   drop function public.revert_promotion_use(uuid,uuid,uuid,text), public.branch_promotion_is_public(uuid,uuid,
--     public.promotion_type,jsonb,date,date), private.promotion_candidate(uuid), private.promotion_base_amount(uuid),
--     private.promotion_int_param(jsonb,text,integer,integer), private.booking_benefit_discount(uuid),
--     private.discount_card_benefit(uuid,uuid), private.recompute_open_shift_totals(uuid),
--     private.branch_promotions_track_deactivation() cascade;
--   drop table public.promotion_use_reverts; alter table public.branch_promotions drop column deactivated_at;
--   alter table public.branch_promotions drop constraint branch_promotions_params_by_type_check, add the old
--     branch_promotions_params_check of 20261118235000_value_range_checks.sql;
--   re-run can_use_promotion, apply_promotion_to_booking, save_staff_shift_command_internal_v1 from
--     20261220090000_finance_review_fixes.sql, get_client_visit_count from 20261119120000, and
--     update_booking_status_with_promotion from 20261109090100; recreate the policy
--     "Public can view active branch promotions" of the baseline (CURRENT_DATE window).
--   Bookings settled meanwhile keep their promotion_applied snapshots and usage rows.
begin;
set local lock_timeout = '5s';

-- ---------------------------------------------------------------- R6 deactivation time
alter table public.branch_promotions add column if not exists deactivated_at timestamptz;
comment on column public.branch_promotions.deactivated_at is
    'When is_active last became false (null while active). A visit that started before it still gets the promotion.';

create or replace function private.branch_promotions_track_deactivation()
returns trigger language plpgsql set search_path = pg_catalog, public as $$
begin
    if new.is_active then
        new.deactivated_at := null;
    elsif tg_op = 'UPDATE' and old.is_active then
        new.deactivated_at := now();
    elsif tg_op = 'INSERT' then
        -- Created switched off: it was never active, nothing to keep.
        new.deactivated_at := null;
    else
        new.deactivated_at := old.deactivated_at;
    end if;
    return new;
end;
$$;
revoke all on function private.branch_promotions_track_deactivation() from public;
drop trigger if exists branch_promotions_track_deactivation on public.branch_promotions;
create trigger branch_promotions_track_deactivation before insert or update of is_active, deactivated_at
    on public.branch_promotions for each row execute function private.branch_promotions_track_deactivation();

-- ---------------------------------------------------------------- R2 params by type
alter table public.branch_promotions drop constraint if exists branch_promotions_params_check;
alter table public.branch_promotions drop constraint if exists branch_promotions_params_by_type_check;
alter table public.branch_promotions add constraint branch_promotions_params_by_type_check check (
    case promotion_type
        when 'free_after_n_visits' then
            case when jsonb_typeof(params -> 'visit_count') = 'number'
                then (params ->> 'visit_count')::numeric between 2 and 1000
                    and (params ->> 'visit_count')::numeric = trunc((params ->> 'visit_count')::numeric)
                else false end
        when 'first_visit_discount' then
            case when jsonb_typeof(params -> 'discount_percent') = 'number'
                then (params ->> 'discount_percent')::numeric between 1 and 100
                    and (params ->> 'discount_percent')::numeric = trunc((params ->> 'discount_percent')::numeric)
                else false end
        -- Hidden types (R1): the old rule, a percent from 1 to 100 when present.
        else not (params ? 'discount_percent')
            or case when jsonb_typeof(params -> 'discount_percent') = 'number'
                then (params ->> 'discount_percent')::numeric between 1 and 100 else false end
    end
) not valid;
-- Prod has one inactive test row; a legacy row that does not pass keeps the constraint NOT VALID (new and
-- changed rows are still checked) instead of failing the deploy.
do $$
begin
    alter table public.branch_promotions validate constraint branch_promotions_params_by_type_check;
exception when check_violation then
    raise notice 'branch_promotions_params_by_type_check left NOT VALID: a legacy row does not pass';
end;
$$;

-- ---------------------------------------------------------------- R7 revert journal
create table if not exists public.promotion_use_reverts (
    id uuid primary key default gen_random_uuid(),
    booking_id uuid not null references public.bookings(id) on delete cascade,
    biz_id uuid not null references public.businesses(id) on delete cascade,
    client_id uuid,
    promotion_id uuid,
    promotion_applied jsonb not null,
    reason text not null check (length(btrim(reason)) between 3 and 500),
    reverted_by uuid not null,
    reverted_at timestamptz not null default now()
);
create index if not exists promotion_use_reverts_booking_idx on public.promotion_use_reverts(booking_id);
create index if not exists promotion_use_reverts_biz_idx on public.promotion_use_reverts(biz_id, reverted_at desc);
alter table public.promotion_use_reverts enable row level security;
revoke all on table public.promotion_use_reverts from public, anon, authenticated;
grant select, insert on table public.promotion_use_reverts to service_role;
comment on table public.promotion_use_reverts is
    'Promotions undone by a manager (revert_promotion_use): the removed snapshot, who and why. Service role only.';

-- ---------------------------------------------------------------- helpers
-- An integer param in [min, max], or null: never raises on text, fractions, huge numbers or a missing key.
create or replace function private.promotion_int_param(p_params jsonb, p_key text, p_min integer, p_max integer)
returns integer language plpgsql immutable set search_path = pg_catalog as $$
declare v numeric;
begin
    if p_params is null or jsonb_typeof(p_params -> p_key) is distinct from 'number' then return null; end if;
    v := (p_params ->> p_key)::numeric;
    if v <> trunc(v) or v < p_min or v > p_max then return null; end if;
    return v::integer;
exception when others then
    return null;
end;
$$;
revoke all on function private.promotion_int_param(jsonb, text, integer, integer) from public;

-- R4: the amount the promotion is computed from. The save's preview passes the amounts being saved
-- (kezek.promotion_base, transaction-local, set and rolled back inside the preview); otherwise the shift line
-- of the booking (its pre-discount amount when a benefit price was saved, else the typed amount); otherwise
-- the catalog price.
create or replace function private.promotion_base_amount(p_booking_id uuid)
returns numeric language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_map text; v_amount numeric; v_line record;
begin
    v_map := nullif(current_setting('kezek.promotion_base', true), '');
    if v_map is not null and (v_map::jsonb) ? p_booking_id::text then
        v_amount := ((v_map::jsonb) ->> p_booking_id::text)::numeric;
        if v_amount is not null and v_amount > 0 then return v_amount; end if;
        return coalesce(private.booking_catalog_amount(p_booking_id), 0);
    end if;
    select i.service_amount, i.benefit_price, i.discount_amount into v_line
      from public.staff_shift_items i where i.booking_id = p_booking_id limit 1;
    if found then
        if v_line.benefit_price is not null and v_line.service_amount = v_line.benefit_price
            and coalesce(v_line.benefit_price, 0) + coalesce(v_line.discount_amount, 0) > 0 then
            return v_line.benefit_price + coalesce(v_line.discount_amount, 0);
        end if;
        if v_line.benefit_price is null and coalesce(v_line.service_amount, 0) > 0 then
            return v_line.service_amount;
        end if;
    end if;
    return coalesce(private.booking_catalog_amount(p_booking_id), 0);
end;
$$;
revoke all on function private.promotion_base_amount(uuid) from public;

-- The discount the salon covers on a settled booking's line: a prepaid package visit 0, a discount card
-- catalog - price, a promotion original - final of its snapshot (P13: never the live catalog).
create or replace function private.booking_benefit_discount(p_booking_id uuid)
returns numeric language sql stable security definer set search_path = pg_catalog, public as $$
    select case
        when b.subscription_applied is not null then
            case when coalesce((b.subscription_applied ->> 'prepaid')::boolean, false) then 0
                else greatest(coalesce(private.booking_catalog_amount(b.id), 0)
                    - coalesce((b.subscription_applied ->> 'final_amount')::numeric, 0), 0) end
        when b.promotion_applied is not null then
            greatest(coalesce((b.promotion_applied ->> 'original_amount')::numeric, private.booking_catalog_amount(b.id), 0)
                - coalesce((b.promotion_applied ->> 'final_amount')::numeric, 0), 0)
        else 0 end
    from public.bookings b where b.id = p_booking_id;
$$;
revoke all on function private.booking_benefit_discount(uuid) from public;

-- What a discount card (a package sold without a price) would take off this visit; same formula as
-- apply_visit_package_to_booking_impl_20261109.
create or replace function private.discount_card_benefit(p_booking_id uuid, p_package_id uuid)
returns numeric language sql stable security definer set search_path = pg_catalog, public as $$
    select greatest(base - greatest(0, case when p.discount_type = 'percent'
            then round(base * (1 - least(p.discount_value, 100) / 100), 2)
            else least(p.discount_value, base) end), 0)
    from (select coalesce(private.booking_catalog_amount(p_booking_id), 0) as base) x
    join public.client_visit_packages cvp on cvp.id = p_package_id
    join public.visit_package_plans p on p.id = cvp.plan_id;
$$;
revoke all on function private.discount_card_benefit(uuid, uuid) from public;

-- ---------------------------------------------------------------- R3 counting
create or replace function public.get_client_visit_count(p_client_id uuid, p_branch_id uuid, p_exclude_booking_id uuid)
returns integer language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare v_start timestamptz; v_count integer;
begin
    -- 20261226090400: paid visits of the client in the branch that start before the booking being priced
    -- (equal start: lower booking id first), whatever their end time; without a booking, every paid visit.
    select start_at into v_start from public.bookings where id = p_exclude_booking_id;
    select count(*)::integer into v_count
      from public.bookings b
     where b.client_id = p_client_id
       and b.branch_id = p_branch_id
       and b.status = 'paid'
       and b.id is distinct from p_exclude_booking_id
       and (v_start is null or b.start_at < v_start or (b.start_at = v_start and b.id < p_exclude_booking_id));
    return coalesce(v_count, 0);
end;
$$;

-- R1-R3, R6: whether one promotion applies to one booking. Never raises on params.
create or replace function public.can_use_promotion(p_client_id uuid, p_branch_id uuid, p_promotion_id uuid, p_booking_id uuid)
returns boolean language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare
    v_promotion public.branch_promotions;
    v_booking public.bookings;
    v_tz text; v_day date; v_n integer; v_count integer;
begin
    if p_client_id is null then return false; end if;
    select * into v_promotion from public.branch_promotions where id = p_promotion_id and branch_id = p_branch_id;
    if not found or v_promotion.promotion_type not in ('free_after_n_visits', 'first_visit_discount') then
        return false;
    end if;
    select * into v_booking from public.bookings where id = p_booking_id;
    v_tz := coalesce((select nullif(btrim(z.tz), '') from public.businesses z where z.id = v_promotion.biz_id), 'Asia/Bishkek');
    v_day := coalesce((v_booking.start_at at time zone v_tz)::date, (now() at time zone v_tz)::date);
    -- Active, or switched off after the visit started (R6).
    if not (v_promotion.is_active
            or (v_booking.id is not null and v_promotion.deactivated_at is not null
                and v_promotion.deactivated_at > v_booking.start_at)) then
        return false;
    end if;
    if (v_promotion.valid_from is not null and v_promotion.valid_from > v_day)
        or (v_promotion.valid_to is not null and v_promotion.valid_to < v_day) then
        return false;
    end if;

    if v_promotion.promotion_type = 'free_after_n_visits' then
        v_n := private.promotion_int_param(v_promotion.params, 'visit_count', 2, 1000);
        if v_n is null then return false; end if;
        v_count := public.get_client_visit_count(p_client_id, p_branch_id, p_booking_id);
        if (v_count + 1) % v_n <> 0 then return false; end if;
        -- The same promotion already given to a parallel booking (same start) of this client.
        if v_booking.id is not null and exists (
            select 1 from public.client_promotion_usage u join public.bookings ob on ob.id = u.booking_id
             where u.client_id = p_client_id and u.promotion_id = p_promotion_id
               and u.booking_id <> v_booking.id and ob.start_at = v_booking.start_at) then
            return false;
        end if;
        return true;
    end if;

    -- first_visit_discount: the first paid visit to the business, given once per business.
    if private.promotion_int_param(v_promotion.params, 'discount_percent', 1, 100) is null then return false; end if;
    if exists (
        select 1 from public.bookings b
         where b.client_id = p_client_id and b.biz_id = v_promotion.biz_id and b.status = 'paid'
           and b.id is distinct from p_booking_id
           and (v_booking.id is null or b.start_at < v_booking.start_at
                or (b.start_at = v_booking.start_at and b.id < v_booking.id))) then
        return false;
    end if;
    return not exists (
        select 1 from public.client_promotion_usage u
         where u.client_id = p_client_id and u.biz_id = v_promotion.biz_id
           and u.promotion_type = 'first_visit_discount'
           and u.booking_id is distinct from p_booking_id);
end;
$$;

-- The promotion this booking would get now, priced on private.promotion_base_amount; null when none. No writes.
create or replace function private.promotion_candidate(p_booking_id uuid)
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
    v_base := greatest(coalesce(private.promotion_base_amount(p_booking_id), 0), 0);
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
revoke all on function private.promotion_candidate(uuid) from public;

create or replace function public.apply_promotion_to_booking(p_booking_id uuid)
returns jsonb language plpgsql security definer set search_path to 'pg_catalog', 'public' as $$
declare v_booking public.bookings; v_candidate jsonb; v_usage jsonb;
begin
    select * into v_booking from public.bookings where id = p_booking_id for update;
    perform public.assert_booking_finance_access(p_booking_id);
    if v_booking.promotion_applied is not null then
        return jsonb_build_object('applied', true) || v_booking.promotion_applied;
    end if;
    if v_booking.id is null then raise exception 'Booking not found'; end if;
    if v_booking.status <> 'paid' then
        return jsonb_build_object('applied', false, 'reason', 'Booking status is not paid');
    end if;
    if v_booking.client_id is null then
        return jsonb_build_object('applied', false, 'reason', 'No client_id (guest booking)');
    end if;
    -- R3: one promotion decision at a time per client and business.
    perform pg_advisory_xact_lock(hashtextextended('promotion:' || v_booking.client_id::text || ':' || v_booking.biz_id::text, 0));
    v_candidate := private.promotion_candidate(p_booking_id);
    if v_candidate is null then
        return jsonb_build_object('applied', false, 'reason', 'No applicable promotions');
    end if;
    v_usage := jsonb_build_object('original_amount', v_candidate -> 'original_amount',
        'final_amount', v_candidate -> 'final_amount', 'discount_percent', v_candidate -> 'discount_percent',
        'applied_at', now());
    if v_candidate ->> 'promotion_type' = 'free_after_n_visits' then
        v_usage := v_usage || jsonb_build_object('visit_count',
            public.get_client_visit_count(v_booking.client_id, v_booking.branch_id, p_booking_id) + 1);
    end if;
    insert into public.client_promotion_usage(client_id, branch_id, biz_id, promotion_id, promotion_type, booking_id, usage_data)
    values (v_booking.client_id, v_booking.branch_id, v_booking.biz_id, (v_candidate ->> 'promotion_id')::uuid,
        (v_candidate ->> 'promotion_type')::public.promotion_type, p_booking_id, v_usage);
    update public.bookings set promotion_applied = v_candidate || jsonb_build_object('applied_at', now())
     where id = p_booking_id;
    return jsonb_build_object('applied', true) || v_candidate;
end;
$$;

-- R5: a prepaid package first; a discount card only when it is worth at least the promotion.
create or replace function public.update_booking_status_with_promotion(p_booking_id uuid, p_new_status public.booking_status)
returns jsonb language plpgsql security definer set search_path to 'pg_catalog', 'public' as $$
declare v_booking record; v_result jsonb; v_package uuid; v_candidate jsonb; v_skip_package boolean := false;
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
        and not exists(select 1 from public.client_visit_package_uses where booking_id=p_booking_id) then
        v_package:=public.get_applicable_visit_package_for_booking(p_booking_id);
        if v_package is not null and exists(select 1 from public.client_visit_packages where id=v_package and sale_price is null) then
            perform pg_advisory_xact_lock(hashtextextended('promotion:'||v_booking.client_id::text||':'||v_booking.biz_id::text,0));
            v_candidate:=private.promotion_candidate(p_booking_id);
            v_skip_package:=v_candidate is not null
                and (v_candidate->>'discount_amount')::numeric>private.discount_card_benefit(p_booking_id,v_package);
        end if;
    end if;
    if not v_skip_package then
        v_result:=public.apply_visit_package_to_booking(p_booking_id);
        if v_result->>'applied'='true' then return v_result; end if;
        -- A failed concurrent package debit is an operational failure, not permission to grant another benefit.
        if v_result->>'reason'='Package visit count race' then
            raise exception using errcode='40001',message='PACKAGE_CHANGED';
        end if;
    end if;
    v_result:=public.apply_promotion_to_booking(p_booking_id);
    if v_result ? 'error' then raise exception using errcode='P0001',message='PROMOTION_APPLICATION_FAILED'; end if;
    return coalesce(v_result,jsonb_build_object('applied',false));
end;
$$;

-- ---------------------------------------------------------------- R6 public read
create or replace function public.branch_promotion_is_public(
    p_biz_id uuid, p_branch_id uuid, p_type public.promotion_type, p_params jsonb, p_valid_from date, p_valid_to date)
returns boolean language sql stable security definer set search_path = pg_catalog, public as $$
    select p_type in ('free_after_n_visits', 'first_visit_discount')
       and case p_type when 'free_after_n_visits' then private.promotion_int_param(p_params, 'visit_count', 2, 1000) is not null
                       else private.promotion_int_param(p_params, 'discount_percent', 1, 100) is not null end
       and exists (select 1 from public.branches br where br.id = p_branch_id and br.biz_id = p_biz_id and br.is_active is true)
       and public.business_is_bookable(p_biz_id)
       and (select (p_valid_from is null or p_valid_from <= d) and (p_valid_to is null or p_valid_to >= d)
              from (select (now() at time zone coalesce((select nullif(btrim(z.tz), '') from public.businesses z where z.id = p_biz_id),
                    'Asia/Bishkek'))::date as d) t);
$$;
revoke all on function public.branch_promotion_is_public(uuid, uuid, public.promotion_type, jsonb, date, date) from public;
grant execute on function public.branch_promotion_is_public(uuid, uuid, public.promotion_type, jsonb, date, date)
    to anon, authenticated, service_role;

drop policy if exists "Public can view active branch promotions" on public.branch_promotions;
create policy "Public can view active branch promotions" on public.branch_promotions
    for select to anon, authenticated
    using (is_active and public.branch_promotion_is_public(biz_id, branch_id, promotion_type, params, valid_from, valid_to));

-- ---------------------------------------------------------------- R7 revert
create or replace function private.recompute_open_shift_totals(p_shift_id uuid)
returns void language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_shift public.staff_shifts%rowtype; v_staff record; v_total numeric; v_consumables numeric; v_discount numeric;
    v_pm numeric; v_ps numeric; v_sum numeric; v_master numeric;
begin
    select * into v_shift from public.staff_shifts where id = p_shift_id for update;
    if not found or v_shift.status <> 'open' then return; end if;
    select * into v_staff from public.staff where id = v_shift.staff_id;
    select coalesce(sum(service_amount),0), coalesce(sum(consumables_amount),0), coalesce(sum(discount_amount),0)
      into v_total, v_consumables, v_discount from public.staff_shift_items where shift_id = p_shift_id;
    -- The same split as save_staff_shift_command_internal_v1.
    if private.shift_uses_own_terms(v_shift) then
        v_pm:=coalesce(v_shift.percent_master,60); v_ps:=coalesce(v_shift.percent_salon,40);
    else
        v_pm:=coalesce(v_staff.percent_master,60); v_ps:=coalesce(v_staff.percent_salon,40);
    end if;
    if v_pm<0 or v_pm::text in ('NaN','Infinity','-Infinity') then v_pm:=60; end if;
    if v_ps<0 or v_ps::text in ('NaN','Infinity','-Infinity') then v_ps:=40; end if;
    v_sum:=case when v_pm+v_ps=0 then 100 else v_pm+v_ps end;
    v_master:=round((v_total+v_discount)*v_pm/v_sum);
    update public.staff_shifts set total_amount=v_total, consumables_amount=v_consumables, discount_amount=v_discount,
        percent_master=v_pm*100/v_sum, percent_salon=v_ps*100/v_sum,
        master_share=v_master, salon_share=v_total-v_master+v_consumables
     where id = p_shift_id;
end;
$$;
revoke all on function private.recompute_open_shift_totals(uuid) from public;

create or replace function public.revert_promotion_use(p_biz_id uuid, p_actor_id uuid, p_booking_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path to 'pg_catalog', 'public' as $$
declare v_booking public.bookings; v_reason text; v_line record; v_original numeric;
begin
    if coalesce(nullif(current_setting('role',true),'none'),session_user) not in ('service_role','postgres','supabase_admin') then
        raise exception using errcode='42501',message='FINANCE_FORBIDDEN';
    end if;
    if p_biz_id is null or p_booking_id is null then raise exception using errcode='P0002',message='PROMOTION_NOT_APPLIED'; end if;
    if not public.finance_can_manage_business(p_actor_id,p_biz_id) then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    v_reason:=btrim(coalesce(p_reason,''));
    if length(v_reason)<3 or length(v_reason)>500 then raise exception using errcode='22023',message='PROMOTION_REVERT_REASON_REQUIRED'; end if;
    -- Lock order of save/close: the booking first, then the shift (through the line trigger).
    select * into v_booking from public.bookings where id=p_booking_id and biz_id=p_biz_id for update;
    if not found or v_booking.promotion_applied is null then
        raise exception using errcode='P0002',message='PROMOTION_NOT_APPLIED';
    end if;
    select i.id, i.shift_id, sh.status into v_line from public.staff_shift_items i
      join public.staff_shifts sh on sh.id=i.shift_id where i.booking_id=p_booking_id;
    if found and v_line.status='closed' then
        raise exception using errcode='22023',message='PROMOTION_REVERT_SHIFT_CLOSED';
    end if;
    v_original:=coalesce((v_booking.promotion_applied->>'original_amount')::numeric, private.booking_catalog_amount(p_booking_id), 0);
    insert into public.promotion_use_reverts(booking_id,biz_id,client_id,promotion_id,promotion_applied,reason,reverted_by)
    values(p_booking_id,p_biz_id,v_booking.client_id,nullif(v_booking.promotion_applied->>'promotion_id','')::uuid,
        v_booking.promotion_applied,v_reason,p_actor_id);
    delete from public.client_promotion_usage where booking_id=p_booking_id;
    update public.bookings set promotion_applied=null where id=p_booking_id;
    if v_line.id is not null then
        update public.staff_shift_items set service_amount=v_original, benefit_price=null, discount_amount=0
         where id=v_line.id;
        perform private.recompute_open_shift_totals(v_line.shift_id);
    end if;
    return jsonb_build_object('bookingId',p_booking_id,'restoredAmount',v_original,'shiftId',v_line.shift_id);
end;
$$;
revoke all on function public.revert_promotion_use(uuid,uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.revert_promotion_use(uuid,uuid,uuid,text) to service_role;

-- ---------------------------------------------------------------- R4 shift save: promotion on the line amount
create or replace function public.save_staff_shift_command_internal_v1(
    p_staff_id uuid,p_biz_id uuid,p_shift_date date,p_items jsonb,
    p_actor_id uuid default null,p_allow_create boolean default false,p_expected_revision bigint default null
)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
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
    if v_shift.status<>'open' then raise exception using errcode='40001',message='SHIFT_CLOSED'; end if;
    if p_expected_revision is not null and v_shift.ledger_revision<>p_expected_revision then
        raise exception using errcode='40001',message='SHIFT_STALE';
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
            select benefit_price,discount_amount into v_existing from public.staff_shift_items where id=v_id and shift_id=v_shift.id;
            if v_existing.benefit_price is not null and v_amount=v_existing.benefit_price then
                v_bases:=v_bases||jsonb_build_object(v_booking_id::text,v_existing.benefit_price+coalesce(v_existing.discount_amount,0));
            elsif v_amount>0 then
                v_bases:=v_bases||jsonb_build_object(v_booking_id::text,v_amount);
                v_typed:=v_typed||jsonb_build_object(v_booking_id::text,v_amount);
            else
                v_bases:=v_bases||jsonb_build_object(v_booking_id::text,null);
            end if;
        end if;
        if v_amount>0 or v_consumables>0 or v_tip>0 or v_booking_id is not null or v_name is not null
            or exists(select 1 from public.staff_shift_items where id=v_id and shift_id=v_shift.id) then
            v_items:=v_items||jsonb_build_array(jsonb_build_object('id',v_id,'booking_id',v_booking_id,
                'client_name',v_name,'service_name',v_service,'service_amount',v_amount,'consumables_amount',v_consumables,
                'tip_amount',v_tip,'payment_method',v_method,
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
        end if;
        v_price:=(coalesce(v_booking.subscription_applied,v_booking.promotion_applied)->>'final_amount')::numeric;
        v_prepaid:=coalesce((v_booking.subscription_applied->>'prepaid')::boolean,false);
        if v_price is not null then
            v_prices:=v_prices||jsonb_build_object(v_booking_id::text,v_price);
            v_discounts:=v_discounts||jsonb_build_object(v_booking_id::text,
                -- A prepaid package visit 0; a card catalog - price; a promotion original - final (R4, P13).
                private.booking_benefit_discount(v_booking_id));
            if v_prepaid then v_packages:=v_packages||jsonb_build_object(v_booking_id::text,true); end if;
        elsif v_booking.status not in ('paid','no_show') then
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
                    perform public.update_booking_status_with_promotion(v_booking_id,'paid');
                exception when others then
                    if sqlstate in ('40001','40P01','55P03','57014') then raise; end if;
                    v_settled:=false;
                end;
                if v_settled then
                    select (coalesce(subscription_applied,promotion_applied)->>'final_amount')::numeric,
                            coalesce((subscription_applied->>'prepaid')::boolean,false)
                        into v_price,v_prepaid from public.bookings where id=v_booking_id;
                    if v_price is not null then
                        v_prices:=v_prices||jsonb_build_object(v_booking_id::text,v_price);
                        v_discounts:=v_discounts||jsonb_build_object(v_booking_id::text,
                            private.booking_benefit_discount(v_booking_id));
                        if v_prepaid then v_packages:=v_packages||jsonb_build_object(v_booking_id::text,true); end if;
                    end if;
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
    -- returns to the booking's catalog price instead of keeping, say, a free package visit.
    insert into public.staff_shift_items(id,shift_id,client_name,service_name,service_amount,consumables_amount,booking_id,created_at,
        benefit_price,tip_amount,payment_method,discount_amount)
    select i.id,v_shift.id,i.client_name,i.service_name,
        case when v_prices ? (i.booking_id::text) then (v_prices->>(i.booking_id::text))::numeric
            when e.benefit_price is not null and e.booking_id is not null and i.service_amount=e.benefit_price
                then coalesce(nullif(e.benefit_price+coalesce(e.discount_amount,0),0),nullif(private.booking_catalog_amount(e.booking_id),0),i.service_amount)
            else i.service_amount end,
        i.consumables_amount,i.booking_id,i.created_at,(v_prices->>(i.booking_id::text))::numeric,
        i.tip_amount,
        case when v_packages ? (i.booking_id::text) then 'package' when i.payment_method='package' then 'cash' else i.payment_method end,
        coalesce((v_discounts->>(i.booking_id::text))::numeric,0)
    from jsonb_to_recordset(v_items) as i(id uuid,client_name text,service_name text,service_amount numeric,consumables_amount numeric,
        booking_id uuid,created_at timestamptz,tip_amount numeric,payment_method text)
    left join public.staff_shift_items e on e.id=i.id and e.shift_id=v_shift.id
    on conflict(id) do update set client_name=excluded.client_name,service_name=excluded.service_name,
        service_amount=excluded.service_amount,consumables_amount=excluded.consumables_amount,booking_id=excluded.booking_id,
        benefit_price=excluded.benefit_price,tip_amount=excluded.tip_amount,payment_method=excluded.payment_method,
        discount_amount=excluded.discount_amount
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
$$;

-- The replaced functions keep their grants (CREATE OR REPLACE); the settlement path stays closed to API roles.
revoke all on function public.can_use_promotion(uuid,uuid,uuid,uuid) from public, anon, authenticated;
revoke all on function public.get_client_visit_count(uuid,uuid,uuid) from public, anon, authenticated;
revoke all on function public.apply_promotion_to_booking(uuid) from public, anon, authenticated, service_role;
revoke all on function public.update_booking_status_with_promotion(uuid,public.booking_status) from public, anon, authenticated, service_role;

commit;

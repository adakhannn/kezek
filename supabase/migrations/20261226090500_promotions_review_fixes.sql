-- Promotions fix pack: the architect's code review (10 Dec 2026) on 20261226090400_promotions_fix_pack.sql.
--
-- B1. free_after_n_visits never gives more free visits than earned, whatever order the bookings are settled in
--     (a later booking settled first in the same close, two shifts closing at once). On top of the N-th
--     check, public.can_use_promotion refuses when the client already got as many free visits from this
--     promotion as all their paid visits in the branch (other than this booking, earlier or later) plus this one
--     earn: given >= (paid_others + 1) / N. Every decision runs under the (client, business) advisory lock, so
--     the check is serialized; the same-start guard of 20261226090400 stays.
-- S1. Card vs promotion is decided on the same amount in the save preview and in the close: the catalog price
--     of the booking for both (the card is priced on the catalog anyway). The chosen promotion is still priced
--     on the recorded amount (R4). Before, the preview compared the promotion on the typed amount with the card
--     on the catalog, and the close compared it on the line rebuilt from the card's price, so the two picked
--     different benefits and the first close failed with SHIFT_PRICING_CHANGED. Because the decision no longer
--     reads the line, private.promotion_base_amount's rebuild (benefit_price + discount_amount) only prices a
--     line the promotion priced in the preview: when the card won the preview it wins the close too, and the
--     promotion is not priced. If the benefits changed in between (a card used up elsewhere), the close stops
--     with SHIFT_PRICING_CHANGED as before and the re-save prices it again.
-- N5. A prepaid package (sold at a price) goes first: public.get_applicable_visit_package_for_booking picks a
--     prepaid package before a discount card, then the earliest expiry as before.
-- S2. public.revert_promotion_use locks in the order of save and close: the master, the shift, then the
--     booking (it locked the booking first and could deadlock with a save or a close of the same shift).
-- S3, N10. private.enforce_plan_feature (direct PostgREST writes by client sessions; the API checks the plan
--     itself): for branch_promotions an active row whose type or params change, or whose validity dates bring
--     it back into its window on the business-local today, needs the plan feature, like switching it on.
--     The trigger now fires on update of is_active, promotion_type, params, valid_from, valid_to.
--
-- Rollback (all CREATE OR REPLACE; re-run the previous definitions): can_use_promotion,
--   update_booking_status_with_promotion and revert_promotion_use from 20261226090400_promotions_fix_pack.sql;
--   get_applicable_visit_package_for_booking from 20261220090000_finance_review_fixes.sql;
--   private.enforce_plan_feature from 20261207090100_plan_feature_db_gates.sql and its trigger:
--     drop trigger enforce_plan_feature_promotions on public.branch_promotions;
--     create trigger enforce_plan_feature_promotions before insert or update of is_active on public.branch_promotions
--       for each row execute function private.enforce_plan_feature('promotions');
--   Nothing is stored by this migration; bookings settled meanwhile keep their snapshots and usage rows.
begin;
set local lock_timeout = '5s';

-- ---------------------------------------------------------------- B1 given <= earned
create or replace function public.can_use_promotion(p_client_id uuid, p_branch_id uuid, p_promotion_id uuid, p_booking_id uuid)
returns boolean language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare
    v_promotion public.branch_promotions;
    v_booking public.bookings;
    v_tz text; v_day date; v_n integer; v_count integer; v_total integer; v_given integer;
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
        -- 20261226090500 (B1): never more free visits than earned. All paid visits of the client in the branch
        -- other than this one (earlier or later: a later booking may have been settled first) plus this one
        -- earn (total + 1) / N free visits; the ones this promotion already gave the client count against it.
        select count(*)::integer into v_total from public.bookings b
         where b.client_id = p_client_id and b.branch_id = p_branch_id and b.status = 'paid'
           and b.id is distinct from p_booking_id;
        select count(*)::integer into v_given from public.client_promotion_usage u
         where u.client_id = p_client_id and u.promotion_id = p_promotion_id
           and u.booking_id is distinct from p_booking_id;
        if v_given >= (v_total + 1) / v_n then return false; end if;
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

-- ---------------------------------------------------------------- N5 prepaid package first
create or replace function public.get_applicable_visit_package_for_booking(p_booking_id uuid)
returns uuid language plpgsql stable security definer set search_path to 'pg_catalog', 'public' as $$
declare v_booking record; v_package_id uuid; v_day date;
begin
    perform public.assert_booking_finance_access(p_booking_id);
    select b.id, b.biz_id, b.client_id, b.branch_id, b.service_id, b.status, b.start_at, coalesce(z.tz, 'Asia/Bishkek') as tz
      into v_booking
      from public.bookings b
      join public.businesses z on z.id = b.biz_id
     where b.id = p_booking_id;
    if v_booking.client_id is null or v_booking.status<>'paid'
        or exists(select 1 from public.client_visit_package_uses where booking_id=p_booking_id) then return null; end if;
    -- 20261220090000: the package must be valid on the visit's business-local date (the cron settles a
    -- forgotten shift after midnight), else, without a visit time, on the business's today.
    v_day := coalesce((v_booking.start_at at time zone v_booking.tz)::date, (now() at time zone v_booking.tz)::date);
    -- 20261226090500 (N5, R5): a prepaid package (sold at a price) before a discount card, then the earliest expiry.
    select cvp.id into v_package_id
    from public.client_visit_packages cvp join public.visit_package_plans p on p.id=cvp.plan_id
    where cvp.client_id=v_booking.client_id and p.biz_id=v_booking.biz_id
        and cvp.remaining_visits>0 and cvp.valid_until>=v_day and p.is_active=true
        and (p.service_id is null or p.service_id=v_booking.service_id)
        and (p.branch_ids is null or array_length(p.branch_ids,1) is null or v_booking.branch_id=any(p.branch_ids))
    order by (cvp.sale_price is null),cvp.valid_until,cvp.id limit 1;
    return v_package_id;
end;
$$;

-- ---------------------------------------------------------------- S1 one decision base
create or replace function public.update_booking_status_with_promotion(p_booking_id uuid, p_new_status public.booking_status)
returns jsonb language plpgsql security definer set search_path to 'pg_catalog', 'public' as $$
declare v_booking record; v_result jsonb; v_package uuid; v_candidate jsonb; v_skip_package boolean := false;
    v_catalog numeric; v_promotion_benefit numeric;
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
        -- A prepaid package comes first (N5: it is picked before any card); only a discount card competes.
        v_package:=public.get_applicable_visit_package_for_booking(p_booking_id);
        if v_package is not null and exists(select 1 from public.client_visit_packages where id=v_package and sale_price is null) then
            perform pg_advisory_xact_lock(hashtextextended('promotion:'||v_booking.client_id::text||':'||v_booking.biz_id::text,0));
            v_candidate:=private.promotion_candidate(p_booking_id);
            if v_candidate is not null then
                -- 20261226090500 (S1): both benefits valued on the catalog price, the same in the save preview
                -- and in the close; the promotion that wins is then priced on the recorded amount (R4).
                v_catalog:=greatest(coalesce(private.booking_catalog_amount(p_booking_id),0),0);
                v_promotion_benefit:=case when v_candidate->>'promotion_type'='free_after_n_visits' then v_catalog
                    else v_catalog-round(v_catalog*(100-least(greatest(coalesce((v_candidate->>'discount_percent')::numeric,0),0),100))/100,2) end;
                v_skip_package:=v_promotion_benefit>private.discount_card_benefit(p_booking_id,v_package);
            end if;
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

-- ---------------------------------------------------------------- S2 revert lock order
create or replace function public.revert_promotion_use(p_biz_id uuid, p_actor_id uuid, p_booking_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path to 'pg_catalog', 'public' as $$
declare v_booking public.bookings; v_reason text; v_line record; v_original numeric; v_shift_id uuid;
begin
    if coalesce(nullif(current_setting('role',true),'none'),session_user) not in ('service_role','postgres','supabase_admin') then
        raise exception using errcode='42501',message='FINANCE_FORBIDDEN';
    end if;
    if p_biz_id is null or p_booking_id is null then raise exception using errcode='P0002',message='PROMOTION_NOT_APPLIED'; end if;
    if not public.finance_can_manage_business(p_actor_id,p_biz_id) then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    v_reason:=btrim(coalesce(p_reason,''));
    if length(v_reason)<3 or length(v_reason)>500 then raise exception using errcode='22023',message='PROMOTION_REVERT_REASON_REQUIRED'; end if;
    -- 20261226090500 (S2): the lock order of save and close: the master, the shift, then the booking. A
    -- booking's line never moves to another shift (SHIFT_BOOKING_ROW_LOCKED), so the shift found here holds.
    select i.shift_id into v_shift_id from public.staff_shift_items i
      join public.staff_shifts sh on sh.id=i.shift_id
     where i.booking_id=p_booking_id and sh.biz_id=p_biz_id limit 1;
    if v_shift_id is not null then
        perform 1 from public.staff s join public.staff_shifts sh on sh.staff_id=s.id where sh.id=v_shift_id for update of s;
        perform 1 from public.staff_shifts where id=v_shift_id for update;
    end if;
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

-- ---------------------------------------------------------------- S3, N10 plan gate on direct writes
create or replace function private.enforce_plan_feature()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_feature text := tg_argv[0];
    v_launched boolean;
    v_features text[];
    v_gated boolean := false;
    v_day date;
begin
    -- Client sessions only: the server paths check the plan before writing.
    if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') not in ('anon', 'authenticated') then
        return new;
    end if;
    if new.is_active is not true then
        return new;
    end if;
    if tg_op = 'INSERT' or old.is_active is not true then
        v_gated := true;
    elsif tg_table_name = 'branch_promotions' then
        -- 20261226090500 (S3): an active promotion whose type or params change gives something new.
        v_gated := new.promotion_type is distinct from old.promotion_type or new.params is distinct from old.params;
        -- N10: new dates that bring an active promotion back into its window on the business-local today.
        if not v_gated and (new.valid_from is distinct from old.valid_from or new.valid_to is distinct from old.valid_to) then
            v_day := (now() at time zone coalesce((select nullif(btrim(z.tz), '') from public.businesses z where z.id = new.biz_id),
                'Asia/Bishkek'))::date;
            v_gated := not ((old.valid_from is null or old.valid_from <= v_day) and (old.valid_to is null or old.valid_to >= v_day))
                and (new.valid_from is null or new.valid_from <= v_day) and (new.valid_to is null or new.valid_to >= v_day);
        end if;
    end if;
    if not v_gated then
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

drop trigger if exists enforce_plan_feature_promotions on public.branch_promotions;
create trigger enforce_plan_feature_promotions
    before insert or update of is_active, promotion_type, params, valid_from, valid_to on public.branch_promotions
    for each row execute function private.enforce_plan_feature('promotions');

-- The replaced functions keep their grants (CREATE OR REPLACE); restated for the settlement path.
revoke all on function public.can_use_promotion(uuid,uuid,uuid,uuid) from public, anon, authenticated;
revoke all on function public.update_booking_status_with_promotion(uuid,public.booking_status) from public, anon, authenticated, service_role;
revoke all on function public.revert_promotion_use(uuid,uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.revert_promotion_use(uuid,uuid,uuid,text) to service_role;

commit;

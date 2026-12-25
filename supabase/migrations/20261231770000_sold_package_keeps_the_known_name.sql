-- A sold package keeps the name the business knows the client by.
--
-- The sale kept only the name of the client's profile. An account without one (signed in by phone) stood in «Проданные пакеты» as «Клиент
-- без имени» and in «Финансы → Пакеты» as «—», although the client's card, from which a package is sold since 25 December 2026, shows the
-- name of the latest visit or the name the owner typed in «Добавить клиента». Found on the live site that day (B-075).
--
-- private.account_name_in_business finds the name the way public.business_client_card does (20261231580000): the profile, the latest visit
-- with a name (the client's own, or a guest's with the same confirmed or merged phone), an earlier package, the owner's list. It does not
-- ask private.client_card_resolve: that one refuses the team and an account the sale itself makes a client here. If the card changes its
-- order, change it here too: scripts/sql/probe-sold-package-name.sql compares the two.
-- public.sell_visit_package is the body of 20261227090200 with one line replaced. The packages sold before without a name get it the same
-- way; those whose client has no name anywhere, or no account any more, stay without one.
--
-- The name may now be one the salon typed for itself or a guest left with the same phone (public.business_clients is closed to clients
-- for that reason), so a client's own session no longer reads the column. «Мои пакеты» never asked for it; the salon's pages and the
-- reports read it on the server.
--
-- ORDER: after 20261231760000; independent of the site and the app (both show client_visit_packages.client_name when the profile has none).
-- Rollback: public.sell_visit_package of 20261227090200, drop function private.account_name_in_business(uuid,uuid), then supabase migration
-- repair --status reverted 20261231770000. The names filled here stay (the same business already sees them in the client's card), and so
-- does the closed column.
--
-- Probe after applying: scripts/sql/probe-sold-package-name.sql (synthetic rows only, always rolled back).

begin;

set local lock_timeout = '5s';

create or replace function private.account_name_in_business(p_biz_id uuid, p_account uuid)
returns text
language plpgsql
stable
set search_path = pg_catalog, public
as $$
declare
    v_name text;
    v_phone text;
    v_phones text[];
    v_rows uuid[];
begin
    select nullif(btrim(pr.full_name), '') into v_name from public.profiles pr where pr.id = p_account;
    if v_name is not null then
        return left(v_name, 200);
    end if;

    -- The phones the business knows the account by: the confirmed one, unless its guest card was merged into another, and the merged ones.
    select public.normalize_booking_phone(u.phone) into v_phone
      from auth.users u
     where u.id = p_account and u.phone_confirmed_at is not null and u.deleted_at is null;
    v_rows := private.client_card_rows(p_biz_id, p_account, v_phone);
    select coalesce(array_agg(distinct x.phone), '{}'::text[]) into v_phones
      from (select v_phone as phone
             where v_phone is not null
               and not exists (select 1 from public.business_clients g
                                where g.biz_id = p_biz_id and g.client_id is null and g.anonymized_at is null
                                  and g.phone_e164 = v_phone and g.merged_into_id is not null)
            union
            select c.phone_e164 from public.business_clients c
             where c.id = any (v_rows) and c.merged_into_id is not null and c.phone_e164 is not null) x;

    select btrim(b.client_name) into v_name
      from public.bookings b
     where b.biz_id = p_biz_id and nullif(btrim(b.client_name), '') is not null
       and (b.client_id = p_account
            or (b.client_id is null and cardinality(v_phones) > 0 and public.normalize_booking_phone(b.client_phone) = any (v_phones)))
     order by b.start_at desc, b.id desc
     limit 1;
    if v_name is null then
        select btrim(cvp.client_name) into v_name
          from public.client_visit_packages cvp
          join public.visit_package_plans pl on pl.id = cvp.plan_id
         where cvp.client_id = p_account and pl.biz_id = p_biz_id and nullif(btrim(cvp.client_name), '') is not null
         order by cvp.purchased_at desc, cvp.id desc
         limit 1;
    end if;
    if v_name is null then
        select c.imported_name into v_name
          from public.business_clients c
         where c.id = any (v_rows) and c.imported_name is not null
         order by (c.merged_into_id is not null), c.created_at, c.id
         limit 1;
    end if;
    return left(v_name, 200);
end;
$$;

revoke all on function private.account_name_in_business(uuid, uuid) from public;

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
    -- 20261231770000: not the name of the profile alone.
    v_name:=private.account_name_in_business(p_biz_id,p_client_id);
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

revoke select (client_name) on table public.client_visit_packages from anon, authenticated;

update public.client_visit_packages cvp
   set client_name = known.name
  from (select p.id, private.account_name_in_business(pl.biz_id, p.client_id) as name
          from public.client_visit_packages p
          join public.visit_package_plans pl on pl.id = p.plan_id
         where p.client_id is not null and nullif(btrim(p.client_name), '') is null) known
 where known.id = cvp.id and known.name is not null;

commit;

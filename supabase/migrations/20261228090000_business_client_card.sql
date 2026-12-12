-- Client card, step 1 (light CRM, read only): the «Клиенты» list and the card of one client of a business
-- for its owner, admins and managers (and the platform admin, as dashboard_bookings_page). No new data:
-- both reads are computed from bookings, shift lines, visit packages and reviews.
--
-- The client key inside a business:
--   a:<auth user id>  an account with its own bookings here or a visit package of this business (a package can be
--                     sold to an account that never booked: such a client has a card with packages and «Потрачено»
--                     and an empty history);
--   p:<E.164 phone>   a guest booking (client_id null), public.normalize_booking_phone(client_phone); a guest
--                     without a parseable phone has no card.
-- An account card also takes the guest bookings of the same business whose normalized phone equals the
-- account's CONFIRMED phone (auth.users.phone with phone_confirmed_at, as find_accounts_by_contact) - never
-- profiles.phone, which nobody confirms. Such a guest key is not listed; the card resolves it to the account
-- (client.key in the answer is the canonical key).
-- The business's own team (the rule of private.is_business_team_member, as in ratings, evaluated as two sets once
-- per call) is left out of the list, and its card is CLIENT_CARD_NOT_FOUND.
--
-- «Потрачено» (spent), docs/FINANCE_RULES.md as of 20261227090200:
--   + every shift line of the client's bookings: service_amount (what the visit was charged, after the
--     promotion/card discount; discount_amount is the salon's benefit, not the client's money) minus its prepaid
--     part (a "package" line wholly, else least(package_amount, service_amount)), as read_daily_cash_report;
--     tips (tip_amount) and consumables never count; a booking without a line adds nothing;
--   + every visit package of this business sold to the client: sale_price - refund_amount (a cancelled sale
--     counts what the client kept paid; a free card counts 0). The package counts at its sale, its visits do not.
--
-- public.business_clients_page(biz, search, sort, limit, offset) -> { total, items[] }
-- public.business_client_card(biz, key, history_limit, history_offset, locale) -> the card
-- Access: the service role, or public.finance_can_manage_business(auth.uid(), biz); otherwise 42501
-- CLIENT_CARD_FORBIDDEN. Bad arguments 22023 CLIENT_CARD_BAD_*; a key that is not a client here (no bookings and
-- no package of this business, or a team member) P0002 CLIENT_CARD_NOT_FOUND. Execute: authenticated and service_role only.
--
-- Rollback: drop function public.business_client_card(uuid, text, integer, integer, text);
--   drop function public.business_clients_page(uuid, text, text, integer, integer);
--   drop index public.bookings_biz_client_start_idx; drop index public.bookings_biz_guest_phone_idx.
begin;
set local lock_timeout = '5s';

-- One client's bookings in a business: accounts by (biz, client), guests by (biz, normalized phone).
create index if not exists bookings_biz_client_start_idx on public.bookings (biz_id, client_id, start_at desc)
    where client_id is not null;
create index if not exists bookings_biz_guest_phone_idx on public.bookings (biz_id, public.normalize_booking_phone(client_phone))
    where client_id is null;

create or replace function public.business_clients_page(
    p_biz_id uuid,
    p_search text default null,
    p_sort text default 'lastVisit',
    p_limit integer default 30,
    p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_actor uuid := auth.uid();
    v_raw text := left(nullif(btrim(coalesce(p_search, '')), ''), 100);
    v_pattern text;
    v_digits text;
    v_digits_intl text;
    v_sort text := coalesce(nullif(btrim(p_sort), ''), 'lastVisit');
    v_limit integer := least(greatest(coalesce(p_limit, 30), 1), 100);
    v_offset integer := least(greatest(coalesce(p_offset, 0), 0), 100000);
    v_today date;
    v_result jsonb;
begin
    if p_biz_id is null
       or not (coalesce(auth.role(), '') = 'service_role'
               or coalesce(public.finance_can_manage_business(v_actor, p_biz_id), false)) then
        raise exception 'CLIENT_CARD_FORBIDDEN' using errcode = '42501';
    end if;
    if v_sort not in ('lastVisit', 'visits', 'spent') then
        raise exception 'CLIENT_CARD_BAD_SORT' using errcode = '22023';
    end if;
    v_today := (now() at time zone public.finance_business_timezone(p_biz_id))::date;

    if v_raw is not null then
        -- a literal substring: the backslash is the LIKE escape character
        v_pattern := '%' || replace(replace(replace(v_raw, chr(92), chr(92) || chr(92)), '%', chr(92) || '%'), '_', chr(92) || '_') || '%';
        -- phones are stored as +996555123456 and as free text from the desk (0555 12-34-56)
        if v_raw ~ '^[0-9 ()+.-]+$' and length(regexp_replace(v_raw, '[^0-9]', '', 'g')) >= 3 then
            v_digits := regexp_replace(v_raw, '[^0-9]', '', 'g');
            -- a local number typed with its leading 0 also finds the +996 form
            if left(v_digits, 1) = '0' and length(v_digits) >= 4 then
                v_digits_intl := '996' || substr(v_digits, 2);
            end if;
        end if;
    end if;

    with pkg_acc as (
        -- accounts with a visit package of this business, booked here or not
        select distinct cvp.client_id as id
          from public.client_visit_packages cvp
          join public.visit_package_plans pl on pl.id = cvp.plan_id
         where pl.biz_id = p_biz_id and cvp.client_id is not null
    ), acc as (
        select b.client_id as id
          from public.bookings b
         where b.biz_id = p_biz_id and b.client_id is not null
        union
        select pa.id from pkg_acc pa
    ), acc_contact as (
        select a.id,
               case when u.phone_confirmed_at is not null and u.deleted_at is null
                    then public.normalize_booking_phone(u.phone) end as phone,
               case when u.email_confirmed_at is not null and u.deleted_at is null
                    then nullif(btrim(u.email), '') end as email,
               nullif(btrim(pr.full_name), '') as profile_name
          from acc a
          left join auth.users u on u.id = a.id
          left join public.profiles pr on pr.id = a.id
    ), phone_owner as (
        select distinct on (c.phone) c.phone, c.id
          from acc_contact c
         where c.phone is not null
         order by c.phone, c.id
    ), base as materialized (
        -- the phone of a guest booking is normalized once
        select b.id, b.status, b.start_at, b.client_name, b.client_phone, b.client_email, b.client_id,
               case when b.client_id is null then public.normalize_booking_phone(b.client_phone) end as guest_phone
          from public.bookings b
         where b.biz_id = p_biz_id
    ), keyed as (
        select x.id, x.status, x.start_at, x.client_name, x.client_phone, x.client_email,
               coalesce(x.client_id, po.id) as account_id,
               x.guest_phone
          from base x
          left join phone_owner po on x.client_id is null and po.phone = x.guest_phone
    ), team_ids as (
        -- private.is_business_team_member (20261212090000) as two sets, evaluated once per call:
        -- the owner, staff cards and owner/admin/manager/staff roles, and their phones.
        select z.owner_id as id from public.businesses z where z.id = p_biz_id and z.owner_id is not null
        union
        select s.user_id from public.staff s where s.biz_id = p_biz_id and s.user_id is not null
        union
        select ur.user_id from public.user_roles ur join public.roles ro on ro.id = ur.role_id
         where ur.biz_id = p_biz_id and ro.key in ('owner', 'admin', 'manager', 'staff')
    ), team_phones as (
        select x.phone
          from (select public.normalize_booking_phone(s.phone) as phone from public.staff s where s.biz_id = p_biz_id
                union
                select public.normalize_booking_phone(p.phone) from team_ids t join public.profiles p on p.id = t.id) x
         where x.phone is not null
    ), clients as (
        select case when k.account_id is not null then 'a:' || k.account_id::text else 'p:' || k.guest_phone end as key,
               k.account_id,
               max(k.guest_phone) as guest_phone,
               min(k.start_at) as first_visit_at,
               max(k.start_at) filter (where k.status = 'paid') as last_visit_at,
               count(*) filter (where k.status = 'paid') as visits,
               count(*) filter (where k.status = 'no_show') as no_shows,
               count(*) filter (where k.status = 'cancelled') as cancellations,
               (array_agg(btrim(k.client_name) order by k.start_at desc, k.id desc)
                    filter (where nullif(btrim(k.client_name), '') is not null))[1] as booking_name,
               (array_agg(btrim(k.client_phone) order by k.start_at desc, k.id desc)
                    filter (where nullif(btrim(k.client_phone), '') is not null))[1] as booking_phone,
               (array_agg(btrim(k.client_email) order by k.start_at desc, k.id desc)
                    filter (where nullif(btrim(k.client_email), '') is not null))[1] as booking_email,
               coalesce(sum(li.spent), 0) as line_spent,
               coalesce(bool_or(v_raw is not null and (
                    k.client_name ilike v_pattern
                    or k.client_email ilike v_pattern
                    or k.client_phone ilike v_pattern
                    or (v_digits is not null and regexp_replace(coalesce(k.client_phone, ''), '[^0-9]', '', 'g') like '%' || v_digits || '%')
                    or (v_digits_intl is not null and regexp_replace(coalesce(k.client_phone, ''), '[^0-9]', '', 'g') like '%' || v_digits_intl || '%'))),
                    false) as booking_match
          from keyed k
          left join lateral (
              select sum(case when i.payment_method = 'package' then 0
                              else greatest(coalesce(i.service_amount, 0)
                                            - least(coalesce(i.package_amount, 0), coalesce(i.service_amount, 0)), 0) end) as spent
                from public.staff_shift_items i
               where i.booking_id = k.id
          ) li on true
         where k.account_id is not null or k.guest_phone is not null
         group by 1, 2
    ), all_clients as (
        select c.* from clients c
        union all
        -- a package buyer without bookings here: no visits, its packages only
        select 'a:' || pa.id::text, pa.id, null::text, null::timestamptz, null::timestamptz, 0::bigint, 0::bigint, 0::bigint,
               null::text, null::text, null::text, 0::numeric, false
          from pkg_acc pa
         where not exists (select 1 from clients c where c.account_id = pa.id)
    ), enriched as (
        select c.*,
               ac.phone as account_phone,
               ac.email as account_email,
               ac.profile_name,
               coalesce(pk.net, 0) as package_spent,
               coalesce(pk.active, 0) as active_packages,
               pk.client_name as package_name
          from all_clients c
          left join acc_contact ac on ac.id = c.account_id
          left join lateral (
              select sum(case when cvp.sale_price is null then 0
                              else greatest(cvp.sale_price - coalesce(cvp.refund_amount, 0), 0) end) as net,
                     count(*) filter (where cvp.cancelled_at is null and cvp.remaining_visits > 0
                                        and cvp.valid_until >= v_today) as active,
                     (array_agg(btrim(cvp.client_name) order by cvp.purchased_at desc, cvp.id desc)
                          filter (where nullif(btrim(cvp.client_name), '') is not null))[1] as client_name
                from public.client_visit_packages cvp
                join public.visit_package_plans pl on pl.id = cvp.plan_id
               where c.account_id is not null and cvp.client_id = c.account_id and pl.biz_id = p_biz_id
          ) pk on true
    ), shaped as (
        select e.key,
               case when e.account_id is not null then 'account' else 'guest' end as kind,
               coalesce(e.profile_name, e.booking_name, e.package_name) as name,
               case when e.account_id is not null
                    then coalesce(e.account_phone, public.normalize_booking_phone(e.booking_phone), e.booking_phone)
                    else e.guest_phone end as phone,
               coalesce(e.account_email, e.booking_email) as email,
               e.first_visit_at, e.last_visit_at, e.visits, e.no_shows, e.cancellations,
               e.line_spent + e.package_spent as spent,
               e.active_packages,
               e.account_id,
               e.booking_match
          from enriched e
         where not (e.account_id is not null and exists (select 1 from team_ids t where t.id = e.account_id))
           and not exists (select 1 from team_phones tp
                            where tp.phone = case when e.account_id is not null then e.account_phone else e.guest_phone end)
    ), matched as (
        select s.*
          from shaped s
         where v_raw is null
            or s.booking_match
            or s.name ilike v_pattern
            or s.email ilike v_pattern
            or (v_digits is not null and regexp_replace(coalesce(s.phone, ''), '[^0-9]', '', 'g') like '%' || v_digits || '%')
            or (v_digits_intl is not null and regexp_replace(coalesce(s.phone, ''), '[^0-9]', '', 'g') like '%' || v_digits_intl || '%')
    ), page as (
        select m.*
          from matched m
         order by case when v_sort = 'visits' then m.visits end desc nulls last,
                  case when v_sort = 'spent' then m.spent end desc nulls last,
                  m.last_visit_at desc nulls last,
                  m.first_visit_at desc nulls last,
                  m.key
         limit v_limit offset v_offset
    )
    select jsonb_build_object(
        'total', (select count(*) from matched),
        'items', coalesce((
            select jsonb_agg(jsonb_build_object(
                       'key', p.key,
                       'kind', p.kind,
                       'name', p.name,
                       'phone', p.phone,
                       'email', p.email,
                       'firstVisitAt', p.first_visit_at,
                       'lastVisitAt', p.last_visit_at,
                       'visits', p.visits,
                       'noShows', p.no_shows,
                       'cancellations', p.cancellations,
                       'spent', p.spent,
                       'activePackages', p.active_packages)
                   order by case when v_sort = 'visits' then p.visits end desc nulls last,
                            case when v_sort = 'spent' then p.spent end desc nulls last,
                            p.last_visit_at desc nulls last,
                            p.first_visit_at desc nulls last,
                            p.key)
              from page p), '[]'::jsonb))
      into v_result;

    return v_result;
end;
$$;

create or replace function public.business_client_card(
    p_biz_id uuid,
    p_key text,
    p_history_limit integer default 50,
    p_history_offset integer default 0,
    p_locale text default 'ru'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_actor uuid := auth.uid();
    v_key text := btrim(coalesce(p_key, ''));
    v_locale text := case when p_locale in ('ky', 'en') then p_locale else 'ru' end;
    v_limit integer := least(greatest(coalesce(p_history_limit, 50), 1), 100);
    v_offset integer := least(greatest(coalesce(p_history_offset, 0), 0), 100000);
    v_tz text;
    v_today date;
    v_now timestamptz := now();
    v_account uuid;
    v_phone text;
    v_email text;
    v_profile_name text;
    v_package_name text;
    v_ids uuid[];
    v_canonical text;
    v_line_spent numeric;
    v_package_spent numeric;
    v_client jsonb;
    v_summary jsonb;
    v_upcoming jsonb;
    v_history jsonb;
    v_history_total integer;
    v_packages jsonb;
begin
    if p_biz_id is null
       or not (coalesce(auth.role(), '') = 'service_role'
               or coalesce(public.finance_can_manage_business(v_actor, p_biz_id), false)) then
        raise exception 'CLIENT_CARD_FORBIDDEN' using errcode = '42501';
    end if;

    if v_key ~* '^a:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        v_account := substr(v_key, 3)::uuid;
        -- an account is a client here by its own bookings or a package of this business, never only through guest
        -- bookings with its confirmed phone (those open by the guest key, which resolves to the account below)
        if not exists (select 1 from public.bookings b where b.biz_id = p_biz_id and b.client_id = v_account)
           and not exists (select 1 from public.client_visit_packages cvp
                             join public.visit_package_plans pl on pl.id = cvp.plan_id
                            where cvp.client_id = v_account and pl.biz_id = p_biz_id) then
            raise exception 'CLIENT_CARD_NOT_FOUND' using errcode = 'P0002';
        end if;
    elsif v_key ~ '^p:\+[1-9][0-9]{7,14}$' and public.normalize_booking_phone(substr(v_key, 3)) = substr(v_key, 3) then
        v_phone := substr(v_key, 3);
        -- A guest phone that is the confirmed phone of an account that is a client here (own bookings or a package of
        -- this business) belongs to that account's card, as in the list.
        select u.id into v_account
          from auth.users u
         where u.phone in (substr(v_phone, 2), v_phone)
           and u.phone_confirmed_at is not null
           and u.deleted_at is null
           and (exists (select 1 from public.bookings b where b.biz_id = p_biz_id and b.client_id = u.id)
                or exists (select 1 from public.client_visit_packages cvp
                             join public.visit_package_plans pl on pl.id = cvp.plan_id
                            where cvp.client_id = u.id and pl.biz_id = p_biz_id))
         order by u.id
         limit 1;
    else
        raise exception 'CLIENT_CARD_BAD_KEY' using errcode = '22023';
    end if;

    if v_account is not null then
        select case when u.phone_confirmed_at is not null and u.deleted_at is null
                    then public.normalize_booking_phone(u.phone) end,
               case when u.email_confirmed_at is not null and u.deleted_at is null
                    then nullif(btrim(u.email), '') end
          into v_phone, v_email
          from auth.users u
         where u.id = v_account;
        if not found then
            v_phone := null;
            v_email := null;
        end if;
        select nullif(btrim(pr.full_name), '') into v_profile_name from public.profiles pr where pr.id = v_account;
        select btrim(cvp.client_name) into v_package_name
          from public.client_visit_packages cvp
          join public.visit_package_plans pl on pl.id = cvp.plan_id
         where cvp.client_id = v_account and pl.biz_id = p_biz_id and nullif(btrim(cvp.client_name), '') is not null
         order by cvp.purchased_at desc, cvp.id desc
         limit 1;
        v_canonical := 'a:' || v_account::text;
    else
        v_canonical := 'p:' || v_phone;
    end if;

    select array_agg(x.id) into v_ids
      from (select b.id from public.bookings b
             where v_account is not null and b.biz_id = p_biz_id and b.client_id = v_account
            union all
            select b.id from public.bookings b
             where v_phone is not null and b.biz_id = p_biz_id and b.client_id is null
               and public.normalize_booking_phone(b.client_phone) = v_phone) x;

    -- a guest key needs bookings here; an account key was checked above (a package buyer may have none)
    if v_ids is null and v_account is null then
        raise exception 'CLIENT_CARD_NOT_FOUND' using errcode = 'P0002';
    end if;
    v_ids := coalesce(v_ids, '{}'::uuid[]);

    -- The business's own team has no card (the list's rule): the account itself or the client's phone.
    if exists (
        with team as (
            select z.owner_id as id from public.businesses z where z.id = p_biz_id and z.owner_id is not null
            union
            select s.user_id from public.staff s where s.biz_id = p_biz_id and s.user_id is not null
            union
            select ur.user_id from public.user_roles ur join public.roles ro on ro.id = ur.role_id
             where ur.biz_id = p_biz_id and ro.key in ('owner', 'admin', 'manager', 'staff')
        )
        select 1 from team t where v_account is not null and t.id = v_account
        union all
        select 1 from public.staff s
         where v_phone is not null and s.biz_id = p_biz_id and public.normalize_booking_phone(s.phone) = v_phone
        union all
        select 1 from team t join public.profiles pr on pr.id = t.id
         where v_phone is not null and public.normalize_booking_phone(pr.phone) = v_phone
    ) then
        raise exception 'CLIENT_CARD_NOT_FOUND' using errcode = 'P0002';
    end if;

    v_tz := public.finance_business_timezone(p_biz_id);
    v_today := (v_now at time zone v_tz)::date;

    -- Header and summary.
    with b as (
        select b.* from public.bookings b where b.id = any (v_ids)
    ), latest as (
        select (array_agg(btrim(b.client_name) order by b.start_at desc, b.id desc)
                    filter (where nullif(btrim(b.client_name), '') is not null))[1] as name,
               (array_agg(btrim(b.client_phone) order by b.start_at desc, b.id desc)
                    filter (where nullif(btrim(b.client_phone), '') is not null))[1] as phone,
               (array_agg(btrim(b.client_email) order by b.start_at desc, b.id desc)
                    filter (where nullif(btrim(b.client_email), '') is not null))[1] as email,
               min(b.start_at) as first_visit_at,
               max(b.start_at) filter (where b.status = 'paid') as last_visit_at,
               count(*) filter (where b.status = 'paid') as visits,
               count(*) filter (where b.status = 'no_show') as no_shows,
               count(*) filter (where b.status = 'cancelled') as cancellations
          from b
    )
    select jsonb_build_object(
               'key', v_canonical,
               'kind', case when v_account is not null then 'account' else 'guest' end,
               'name', coalesce(v_profile_name, l.name, v_package_name),
               'phone', case when v_account is not null
                             then coalesce(v_phone, public.normalize_booking_phone(l.phone), l.phone)
                             else v_phone end,
               'email', coalesce(v_email, l.email),
               'firstVisitAt', l.first_visit_at),
           jsonb_build_object(
               'lastVisitAt', l.last_visit_at,
               'visits', l.visits,
               'noShows', l.no_shows,
               'cancellations', l.cancellations)
      into v_client, v_summary
      from latest l;

    select coalesce(sum(case when i.payment_method = 'package' then 0
                             else greatest(coalesce(i.service_amount, 0)
                                           - least(coalesce(i.package_amount, 0), coalesce(i.service_amount, 0)), 0) end), 0)
      into v_line_spent
      from public.staff_shift_items i
     where i.booking_id = any (v_ids);

    select coalesce(sum(case when cvp.sale_price is null then 0
                             else greatest(cvp.sale_price - coalesce(cvp.refund_amount, 0), 0) end), 0)
      into v_package_spent
      from public.client_visit_packages cvp
      join public.visit_package_plans pl on pl.id = cvp.plan_id
     where v_account is not null and cvp.client_id = v_account and pl.biz_id = p_biz_id;

    v_summary := v_summary || jsonb_build_object(
        'spent', v_line_spent + v_package_spent,
        'favoriteStaffName', (
            select st.full_name
              from public.bookings b
              join public.staff st on st.id = b.staff_id
             where b.id = any (v_ids) and b.status = 'paid'
             group by st.id, st.full_name
             order by count(*) desc, max(b.start_at) desc, st.id
             limit 1),
        'favoriteServiceName', (
            select case v_locale when 'ky' then coalesce(nullif(btrim(s.name_ky), ''), s.name_ru)
                                 when 'en' then coalesce(nullif(btrim(s.name_en), ''), s.name_ru)
                                 else s.name_ru end
              from (select coalesce(bs.service_id, b.service_id) as service_id, b.start_at
                      from public.bookings b
                      left join public.booking_services bs on bs.booking_id = b.id
                     where b.id = any (v_ids) and b.status = 'paid') x
              join public.services s on s.id = x.service_id
             group by s.id, s.name_ru, s.name_ky, s.name_en
             order by count(*) desc, max(x.start_at) desc, s.id
             limit 1));

    -- Visits: upcoming (pending or confirmed, still ahead) and the history (everything else).
    with rows as (
        select b.id, b.start_at,
               (b.status in ('hold', 'confirmed') and b.start_at > v_now) as upcoming,
               jsonb_build_object(
                   'bookingId', b.id,
                   'startAt', b.start_at,
                   'endAt', b.end_at,
                   'status', b.status,
                   'branchName', br.name,
                   'staffName', st.full_name,
                   'services', coalesce(
                       (select jsonb_agg(case v_locale when 'ky' then coalesce(nullif(btrim(s.name_ky), ''), s.name_ru)
                                                       when 'en' then coalesce(nullif(btrim(s.name_en), ''), s.name_ru)
                                                       else s.name_ru end
                                         order by bs.order_index, bs.id)
                          from public.booking_services bs
                          join public.services s on s.id = bs.service_id
                         where bs.booking_id = b.id),
                       case when sv.id is null then '[]'::jsonb
                            else jsonb_build_array(case v_locale when 'ky' then coalesce(nullif(btrim(sv.name_ky), ''), sv.name_ru)
                                                                 when 'en' then coalesce(nullif(btrim(sv.name_en), ''), sv.name_ru)
                                                                 else sv.name_ru end) end),
                   'amount', li.amount,
                   'paidByPackage', coalesce(li.by_package, false)
                       or exists (select 1 from public.client_visit_package_uses u
                                   where u.booking_id = b.id and u.reverted_at is null),
                   'rating', (select rv.rating from public.reviews rv
                               where rv.booking_id = b.id
                               order by rv.created_at desc, rv.id desc
                               limit 1),
                   'shiftNote', li.note) as item
          from public.bookings b
          left join public.branches br on br.id = b.branch_id
          left join public.staff st on st.id = b.staff_id
          left join public.services sv on sv.id = b.service_id
          left join lateral (
              select sum(i.service_amount) as amount,
                     bool_or(i.payment_method = 'package' or coalesce(i.package_amount, 0) > 0) as by_package,
                     (array_agg(btrim(i.note) order by i.created_at, i.id)
                          filter (where nullif(btrim(i.note), '') is not null))[1] as note
                from public.staff_shift_items i
               where i.booking_id = b.id
          ) li on true
         where b.id = any (v_ids)
    )
    select coalesce((select jsonb_agg(r.item order by r.start_at, r.id) from rows r where r.upcoming), '[]'::jsonb),
           coalesce((select jsonb_agg(h.item order by h.start_at desc, h.id desc)
                       from (select r.* from rows r where not r.upcoming
                              order by r.start_at desc, r.id desc
                              limit v_limit offset v_offset) h), '[]'::jsonb),
           (select count(*) from rows r where not r.upcoming)::integer
      into v_upcoming, v_history, v_history_total;

    -- Active packages of this business (accounts only: a package is sold to an account).
    select coalesce(jsonb_agg(jsonb_build_object(
               'id', cvp.id,
               'planName', case v_locale
                               when 'ky' then coalesce(nullif(btrim(cvp.plan_name_ky), ''), nullif(btrim(pl.name_ky), ''), cvp.plan_name_ru, pl.name_ru)
                               when 'en' then coalesce(nullif(btrim(cvp.plan_name_en), ''), nullif(btrim(pl.name_en), ''), cvp.plan_name_ru, pl.name_ru)
                               else coalesce(cvp.plan_name_ru, pl.name_ru) end,
               'remaining', cvp.remaining_visits,
               'total', coalesce(cvp.visits_total, pl.visit_count),
               'validUntil', cvp.valid_until)
               order by cvp.valid_until, cvp.id), '[]'::jsonb)
      into v_packages
      from public.client_visit_packages cvp
      join public.visit_package_plans pl on pl.id = cvp.plan_id
     where v_account is not null
       and cvp.client_id = v_account
       and pl.biz_id = p_biz_id
       and cvp.cancelled_at is null
       and cvp.remaining_visits > 0
       and cvp.valid_until >= v_today;

    return jsonb_build_object(
        'timezone', v_tz,
        'client', v_client,
        'summary', v_summary,
        'upcoming', v_upcoming,
        'history', v_history,
        'historyTotal', v_history_total,
        'packages', v_packages);
end;
$$;

revoke all on function public.business_clients_page(uuid, text, text, integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.business_clients_page(uuid, text, text, integer, integer) to authenticated, service_role;
revoke all on function public.business_client_card(uuid, text, integer, integer, text) from public, anon, authenticated, service_role;
grant execute on function public.business_client_card(uuid, text, integer, integer, text) to authenticated, service_role;

comment on function public.business_clients_page(uuid, text, text, integer, integer) is
    'Client card step 1: the clients of a business (accounts by client_id, guests by normalized phone) with visits, no-shows, cancellations, spent and active packages; owner/admin/manager or platform admin. 20261228090000.';
comment on function public.business_client_card(uuid, text, integer, integer, text) is
    'Client card step 1: one client of a business by key a:<user id> | p:<E.164>, with summary, upcoming visits, paged history and active packages; owner/admin/manager or platform admin. 20261228090000.';

commit;

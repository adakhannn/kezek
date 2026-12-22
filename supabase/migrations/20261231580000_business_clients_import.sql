-- Loading the owner's client list from a file («Клиенты» → «Загрузить из файла», audit P14).
--
-- A salon that moves to Kezek has its clients in Excel. The site reads the file in the browser and sends only names and
-- phones; a new client becomes a guest card (public.business_clients) with imported_name / imported_at and is listed,
-- found («Из базы» too), opened, merged and erased like any other guest, before the first booking.
--
-- business_clients_import(biz, rows, apply) -> { total, added, existing, duplicates, invalid, team }
--   rows: [{ name, phone }], 1..3000; apply false only counts (the preview). A phone that is already a client here (a
--   guest booking, an account client's confirmed phone, a loaded or merged card) is left as it is; the team is skipped;
--   the same file twice adds nothing. Only clients of THIS business are compared: the answer never tells whether a
--   phone has a Kezek account. Nobody is messaged. Owner only (finance_can_manage_business), as the list.
-- Errors: 42501 CLIENT_CARD_FORBIDDEN, 22023 CLIENT_IMPORT_BAD_ROWS, P0001 CLIENT_IMPORT_LIMIT (20000 loaded cards).
--
-- Erasure: every way that anonymises a card (the guest's data deletion, account deletion, the 7-year job) also clears
-- the loaded name, by one trigger. A loaded card without bookings is anonymised 2555 days after the load.
--
-- Redefined from their live bodies (signatures and grants kept): client_card_resolve, client_card_forget_lapsed_guests,
-- business_clients_page, business_client_card.
--
-- Rollback: restore those four from 20261228110000_business_client_merge.sql (rights: 20261231520000), drop function
--   public.business_clients_import(uuid, jsonb, boolean), drop trigger business_clients_clear_import on
--   public.business_clients, drop function private.client_card_clear_import(), then drop the two columns.
begin;
set local lock_timeout = '5s';

alter table public.business_clients
    add column imported_name text,
    add column imported_at timestamptz,
    add constraint business_clients_imported_name_length check (char_length(imported_name) between 1 and 120);
comment on column public.business_clients.imported_name is 'Name from the owner''s file; shown when no booking, profile or package has one';
comment on column public.business_clients.imported_at is 'When the client was loaded from a file; null for a card that came from bookings';

create or replace function private.client_card_clear_import()
 returns trigger
 language plpgsql
 set search_path to 'pg_catalog', 'public'
as $function$
begin
    new.imported_name := null;
    new.imported_at := null;
    return new;
end;
$function$;
revoke all on function private.client_card_clear_import() from public, anon, authenticated, service_role;

create trigger business_clients_clear_import
    before update on public.business_clients
    for each row when (new.anonymized_at is not null)
    execute function private.client_card_clear_import();

CREATE OR REPLACE FUNCTION private.client_card_resolve(p_biz_id uuid, p_key text, OUT o_account uuid, OUT o_phone text, OUT o_canonical text, OUT o_ids uuid[], OUT o_rows uuid[], OUT o_phones text[])
 RETURNS record
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_key text := btrim(coalesce(p_key, ''));
    v_root_account uuid;
    v_root_phone text;
begin
    if v_key ~* '^a:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        o_account := substr(v_key, 3)::uuid;
        if not exists (select 1 from public.bookings b where b.biz_id = p_biz_id and b.client_id = o_account)
           and not exists (select 1 from public.client_visit_packages cvp
                             join public.visit_package_plans pl on pl.id = cvp.plan_id
                            where cvp.client_id = o_account and pl.biz_id = p_biz_id)
           and not exists (select 1 from public.business_clients c
                             join public.business_clients k on k.merged_into_id = c.id and k.anonymized_at is null
                            where c.biz_id = p_biz_id and c.client_id = o_account and c.anonymized_at is null) then
            raise exception 'CLIENT_CARD_NOT_FOUND' using errcode = 'P0002';
        end if;
    elsif v_key ~ '^p:\+[1-9][0-9]{7,14}$' and public.normalize_booking_phone(substr(v_key, 3)) = substr(v_key, 3) then
        o_phone := substr(v_key, 3);
        select r.client_id, r.phone_e164 into v_root_account, v_root_phone
          from public.business_clients g
          join public.business_clients r on r.id = g.merged_into_id
         where g.biz_id = p_biz_id and g.client_id is null and g.anonymized_at is null and g.phone_e164 = o_phone;
        if found then
            o_account := v_root_account;
            if v_root_account is null then
                o_phone := v_root_phone;
            end if;
        end if;
        if o_account is null then
            -- A guest phone that is the confirmed phone of an account that is a client here belongs to that account.
            select u.id into o_account
              from auth.users u
             where u.phone in (substr(o_phone, 2), o_phone)
               and u.phone_confirmed_at is not null
               and u.deleted_at is null
               and (exists (select 1 from public.bookings b where b.biz_id = p_biz_id and b.client_id = u.id)
                    or exists (select 1 from public.client_visit_packages cvp
                                 join public.visit_package_plans pl on pl.id = cvp.plan_id
                                where cvp.client_id = u.id and pl.biz_id = p_biz_id))
             order by u.id
             limit 1;
        end if;
    else
        raise exception 'CLIENT_CARD_BAD_KEY' using errcode = '22023';
    end if;

    if o_account is not null then
        select case when u.phone_confirmed_at is not null and u.deleted_at is null
                    then public.normalize_booking_phone(u.phone) end
          into o_phone
          from auth.users u
         where u.id = o_account;
        if not found then
            o_phone := null;
        end if;
        o_canonical := 'a:' || o_account::text;
    else
        o_canonical := 'p:' || o_phone;
    end if;

    o_rows := private.client_card_rows(p_biz_id, o_account, o_phone);
    select coalesce(array_agg(distinct x.phone), '{}'::text[]) into o_phones
      from (select o_phone as phone
             where o_phone is not null
               and not exists (select 1 from public.business_clients g
                                where g.biz_id = p_biz_id and g.client_id is null and g.anonymized_at is null
                                  and g.phone_e164 = o_phone and g.merged_into_id is not null)
            union
            select c.phone_e164 from public.business_clients c
             where c.id = any (o_rows) and c.merged_into_id is not null and c.phone_e164 is not null) x;

    select array_agg(x.id) into o_ids
      from (select b.id from public.bookings b
             where o_account is not null and b.biz_id = p_biz_id and b.client_id = o_account
            union all
            select b.id from public.bookings b
             where cardinality(o_phones) > 0 and b.biz_id = p_biz_id and b.client_id is null
               and public.normalize_booking_phone(b.client_phone) = any (o_phones)) x;

    -- a client loaded from the owner's file is a client before the first booking (20261231580000)
    if o_ids is null and o_account is null
       and not exists (select 1 from public.business_clients c where c.id = any (o_rows) and c.imported_at is not null) then
        raise exception 'CLIENT_CARD_NOT_FOUND' using errcode = 'P0002';
    end if;
    o_ids := coalesce(o_ids, '{}'::uuid[]);

    if exists (
        with team as (
            select z.owner_id as id from public.businesses z where z.id = p_biz_id and z.owner_id is not null
            union
            select s.user_id from public.staff s where s.biz_id = p_biz_id and s.user_id is not null
            union
            select ur.user_id from public.user_roles ur join public.roles ro on ro.id = ur.role_id
             where ur.biz_id = p_biz_id and ro.key in ('owner', 'staff')
        )
        select 1 from team t where o_account is not null and t.id = o_account
        union all
        select 1 from public.staff s
         where o_phone is not null and s.biz_id = p_biz_id and public.normalize_booking_phone(s.phone) = o_phone
        union all
        select 1 from team t join public.profiles pr on pr.id = t.id
         where o_phone is not null and public.normalize_booking_phone(pr.phone) = o_phone
    ) then
        raise exception 'CLIENT_CARD_NOT_FOUND' using errcode = 'P0002';
    end if;
end;
$function$;

CREATE OR REPLACE FUNCTION private.client_card_forget_lapsed_guests()
 RETURNS integer
 LANGUAGE sql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    select private.client_card_anonymize(array(
        select c.id from public.business_clients c
         where c.client_id is null
           and c.anonymized_at is null
           -- a client loaded from a file (or a card merged into this one) lives seven years after the load, as a booking does
           and (c.phone_e164 is null
                or not exists (select 1 from public.business_clients i
                                where (i.id = c.id or i.merged_into_id = c.id) and i.anonymized_at is null
                                  and i.imported_at > now() - interval '2555 days'))
           and (c.phone_e164 is null
                or (not exists (select 1 from public.bookings b
                                 where b.biz_id = c.biz_id and b.client_id is null
                                   and public.normalize_booking_phone(b.client_phone) = c.phone_e164)
                    and not exists (select 1 from public.business_clients k
                                     where k.merged_into_id = c.id and k.anonymized_at is null and k.phone_e164 is not null
                                       and exists (select 1 from public.bookings b
                                                    where b.biz_id = k.biz_id and b.client_id is null
                                                      and public.normalize_booking_phone(b.client_phone) = k.phone_e164))))));
$function$;

CREATE OR REPLACE FUNCTION public.business_clients_page(p_biz_id uuid, p_search text DEFAULT NULL::text, p_sort text DEFAULT 'lastVisit'::text, p_limit integer DEFAULT 30, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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

    with merged_phone as (
        -- step 3: a guest phone merged into another card belongs to that root
        select g.phone_e164 as phone, r.client_id as root_account, r.phone_e164 as root_phone
          from public.business_clients g
          join public.business_clients r on r.id = g.merged_into_id
         where g.biz_id = p_biz_id and g.client_id is null and g.anonymized_at is null
           and g.merged_into_id is not null and g.phone_e164 is not null
    ), imported as (
        -- guests loaded from the owner's file (20261231580000)
        select c.phone_e164 as phone, c.imported_name as name
          from public.business_clients c
         where c.biz_id = p_biz_id and c.client_id is null and c.anonymized_at is null
           and c.merged_into_id is null and c.imported_at is not null and c.phone_e164 is not null
    ), pkg_acc as (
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
        union
        select mp.root_account from merged_phone mp where mp.root_account is not null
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
    ), routed as (
        select x.id, x.status, x.start_at, x.client_name, x.client_phone, x.client_email, x.client_id,
               mp.root_account,
               case when x.client_id is null then coalesce(mp.root_phone, x.guest_phone) end as guest_phone
          from base x
          left join merged_phone mp on x.client_id is null and mp.phone = x.guest_phone
    ), keyed as (
        select x.id, x.status, x.start_at, x.client_name, x.client_phone, x.client_email,
               coalesce(x.client_id, x.root_account, po.id) as account_id,
               x.guest_phone
          from routed x
          left join phone_owner po on x.client_id is null and x.root_account is null and po.phone = x.guest_phone
    ), team_ids as (
        -- private.is_business_team_member (20261212090000) as two sets, evaluated once per call:
        -- the owner, staff cards and owner/admin/staff roles, and their phones.
        select z.owner_id as id from public.businesses z where z.id = p_biz_id and z.owner_id is not null
        union
        select s.user_id from public.staff s where s.biz_id = p_biz_id and s.user_id is not null
        union
        select ur.user_id from public.user_roles ur join public.roles ro on ro.id = ur.role_id
         where ur.biz_id = p_biz_id and ro.key in ('owner', 'staff')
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
        union all
        -- a loaded guest without bookings here; one whose phone is an account client's belongs to that account
        select 'p:' || i.phone, null::uuid, i.phone, null::timestamptz, null::timestamptz, 0::bigint, 0::bigint, 0::bigint,
               null::text, null::text, null::text, 0::numeric, false
          from imported i
         where not exists (select 1 from clients c where c.key = 'p:' || i.phone)
           and not exists (select 1 from phone_owner po where po.phone = i.phone)
    ), enriched as (
        select c.*,
               ac.phone as account_phone,
               ac.email as account_email,
               ac.profile_name,
               coalesce(pk.net, 0) as package_spent,
               coalesce(pk.active, 0) as active_packages,
               pk.client_name as package_name,
               im.name as imported_name
          from all_clients c
          left join imported im on c.account_id is null and im.phone = c.guest_phone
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
               coalesce(e.profile_name, e.booking_name, e.package_name, e.imported_name) as name,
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
$function$;

CREATE OR REPLACE FUNCTION public.business_client_card(p_biz_id uuid, p_key text, p_history_limit integer DEFAULT 50, p_history_offset integer DEFAULT 0, p_locale text DEFAULT 'ru'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_actor uuid := auth.uid();
    v_locale text := case when p_locale in ('ky', 'en') then p_locale else 'ru' end;
    v_limit integer := least(greatest(coalesce(p_history_limit, 50), 1), 100);
    v_offset integer := least(greatest(coalesce(p_history_offset, 0), 0), 100000);
    v_role text;
    v_manager boolean;
    v_staff_ids uuid[];
    v_tz text;
    v_today date;
    v_now timestamptz := now();
    v_account uuid;
    v_phone text;
    v_email text;
    v_profile_name text;
    v_package_name text;
    v_imported_name text;
    v_ids uuid[];
    v_rows uuid[];
    v_canonical text;
    v_line_spent numeric;
    v_package_spent numeric;
    v_client jsonb;
    v_summary jsonb;
    v_upcoming jsonb;
    v_history jsonb;
    v_history_total integer;
    v_packages jsonb;
    v_notes jsonb;
    v_merged jsonb := '[]'::jsonb;
    v_suggestions jsonb := '[]'::jsonb;
    v_has_children boolean;
    v_norm text;
    v_seen text[] := '{}'::text[];
    v_cand record;
    v_r record;
    v_cand_has_children boolean;
    v_cand_name text;
    v_cand_stats record;
begin
    select a.o_role, a.o_staff_ids, a.o_account, a.o_phone, a.o_canonical, a.o_ids, a.o_rows
      into v_role, v_staff_ids, v_account, v_phone, v_canonical, v_ids, v_rows
      from private.client_card_access(p_biz_id, p_key, false) a;
    v_manager := v_role = 'manager';

    if v_account is not null then
        select case when u.email_confirmed_at is not null and u.deleted_at is null
                    then nullif(btrim(u.email), '') end
          into v_email
          from auth.users u
         where u.id = v_account;
        if not found then
            v_email := null;
        end if;
        select nullif(btrim(pr.full_name), '') into v_profile_name from public.profiles pr where pr.id = v_account;
        select btrim(cvp.client_name) into v_package_name
          from public.client_visit_packages cvp
          join public.visit_package_plans pl on pl.id = cvp.plan_id
         where cvp.client_id = v_account and pl.biz_id = p_biz_id and nullif(btrim(cvp.client_name), '') is not null
         order by cvp.purchased_at desc, cvp.id desc
         limit 1;
    end if;

    -- the name from the owner's file, when no booking, profile or package has one (20261231580000)
    select c.imported_name into v_imported_name
      from public.business_clients c
     where c.id = any (v_rows) and c.imported_name is not null
     order by (c.merged_into_id is not null), c.created_at, c.id
     limit 1;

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
               'name', coalesce(v_profile_name, l.name, v_package_name, v_imported_name),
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

    if v_manager then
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
    end if;

    v_summary := v_summary || jsonb_build_object(
        -- the business's money is the owner's: a master sees no total
        'spent', case when v_manager then v_line_spent + v_package_spent end,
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

    -- Visits: upcoming (pending or confirmed, still ahead) and the history (everything else). A master sees the
    -- amount of their own visits only.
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
                   'amount', case when v_manager or b.staff_id = any (v_staff_ids) then li.amount end,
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

    -- Active packages of this business (accounts only: a package is sold to an account). No prices.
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

    -- Notes of the root and of every card merged into it: pinned first, then the newest; at most 200.
    select coalesce(jsonb_agg(private.client_card_note_json(n, v_actor, v_manager)
                              order by n.pinned desc, n.created_at desc, n.id), '[]'::jsonb)
      into v_notes
      from (select x.*
              from public.business_client_notes x
             where x.business_client_id = any (v_rows)
               and x.deleted_at is null
             order by x.pinned desc, x.created_at desc, x.id
             limit 200) n;

    -- Step 3, managers only: the open card's masked phone (the confirmation of a deletion names its last 4 digits).
    if v_manager then
        v_client := v_client || jsonb_build_object('maskedPhone', private.client_card_mask_phone(v_client->>'phone'));
    end if;
    -- Step 3, managers only: the cards merged into this one and «возможно, тот же клиент».
    if v_manager then
        select coalesce(jsonb_agg(jsonb_build_object(
                   'key', 'p:' || c.phone_e164,
                   'kind', 'guest',
                   'maskedPhone', private.client_card_mask_phone(c.phone_e164),
                   'mergedAt', c.merged_at,
                   'mergedByName', private.client_card_actor_name(p_biz_id, c.merged_by))
                   order by c.merged_at desc, c.id), '[]'::jsonb),
               count(*) > 0
          into v_merged, v_has_children
          from public.business_clients c
         where c.id = any (v_rows) and c.merged_into_id is not null and c.phone_e164 is not null;

        -- Up to 5 other root cards with the same normalized name that may merge with this one: the guest goes into the
        -- other card; of two guests the candidate goes into this card. A candidate that would have to be the source
        -- but has cards merged into it, and this card when it would be the source and has some, are left out.
        v_norm := private.client_card_norm_name(v_client->>'name');
        if v_norm is not null then
            for v_cand in
                select distinct x.k
                  from (select case when b.client_id is not null then 'a:' || b.client_id::text
                                    else 'p:' || public.normalize_booking_phone(b.client_phone) end as k
                          from public.bookings b
                         where b.biz_id = p_biz_id and private.client_card_norm_name(b.client_name) = v_norm
                        union
                        select 'a:' || pr.id::text
                          from public.profiles pr
                         where pr.id in (select b.client_id from public.bookings b where b.biz_id = p_biz_id and b.client_id is not null)
                           and private.client_card_norm_name(pr.full_name) = v_norm
                        union
                        select 'a:' || cvp.client_id::text
                          from public.client_visit_packages cvp
                          join public.visit_package_plans pl on pl.id = cvp.plan_id
                         where pl.biz_id = p_biz_id and cvp.client_id is not null
                           and private.client_card_norm_name(cvp.client_name) = v_norm
                        union
                        select 'p:' || c.phone_e164
                          from public.business_clients c
                         where c.biz_id = p_biz_id and c.client_id is null and c.anonymized_at is null
                           and c.merged_into_id is null and c.phone_e164 is not null
                           and private.client_card_norm_name(c.imported_name) = v_norm) x
                 where x.k is not null
                 order by x.k
                 limit 30
            loop
                begin
                    select r.o_account, r.o_phone, r.o_canonical, r.o_ids, r.o_rows into v_r
                      from private.client_card_resolve(p_biz_id, v_cand.k) r;
                exception when sqlstate 'P0002' or sqlstate '22023' then
                    continue;
                end;
                if v_r.o_canonical = v_canonical or v_r.o_canonical = any (v_seen) then
                    continue;
                end if;
                v_seen := v_seen || v_r.o_canonical;
                if v_account is not null and v_r.o_account is not null then
                    continue;
                end if;
                select exists (select 1 from public.business_clients c
                                where c.id = any (v_r.o_rows) and c.merged_into_id is not null)
                  into v_cand_has_children;
                if (v_r.o_account is null and v_cand_has_children)
                   or (v_account is null and v_r.o_account is not null and v_has_children) then
                    continue;
                end if;
                select coalesce(
                           (select nullif(btrim(pr.full_name), '') from public.profiles pr where v_r.o_account is not null and pr.id = v_r.o_account),
                           (select btrim(b.client_name) from public.bookings b
                             where b.id = any (v_r.o_ids) and nullif(btrim(b.client_name), '') is not null
                             order by b.start_at desc, b.id desc limit 1),
                           (select btrim(cvp.client_name) from public.client_visit_packages cvp
                              join public.visit_package_plans pl on pl.id = cvp.plan_id
                             where v_r.o_account is not null and cvp.client_id = v_r.o_account and pl.biz_id = p_biz_id
                               and nullif(btrim(cvp.client_name), '') is not null
                             order by cvp.purchased_at desc, cvp.id desc limit 1),
                           (select c.imported_name from public.business_clients c
                             where c.id = any (v_r.o_rows) and c.imported_name is not null
                             order by (c.merged_into_id is not null), c.created_at, c.id limit 1))
                  into v_cand_name;
                if private.client_card_norm_name(v_cand_name) is distinct from v_norm then
                    continue;
                end if;
                select count(*) filter (where b.status = 'paid') as visits,
                       max(b.start_at) filter (where b.status = 'paid') as last_visit_at
                  into v_cand_stats
                  from public.bookings b
                 where b.id = any (v_r.o_ids);
                v_suggestions := v_suggestions || jsonb_build_array(jsonb_build_object(
                    'key', v_r.o_canonical,
                    'kind', case when v_r.o_account is not null then 'account' else 'guest' end,
                    'name', v_cand_name,
                    'maskedPhone', private.client_card_mask_phone(v_r.o_phone),
                    'visits', v_cand_stats.visits,
                    'lastVisitAt', v_cand_stats.last_visit_at));
                exit when jsonb_array_length(v_suggestions) >= 5;
            end loop;
        end if;
    end if;

    return jsonb_build_object(
        'timezone', v_tz,
        'viewer', jsonb_build_object('role', v_role, 'canSeeMoney', v_manager, 'canManageAllNotes', v_manager,
                                     'canMerge', v_manager, 'canDeleteGuestData', v_manager and v_account is null),
        'client', v_client,
        'summary', v_summary,
        'upcoming', v_upcoming,
        'history', v_history,
        'historyTotal', v_history_total,
        'packages', v_packages,
        'notes', v_notes,
        'merged', v_merged,
        'suggestions', v_suggestions);
end;
$function$;

create or replace function public.business_clients_import(p_biz_id uuid, p_rows jsonb, p_apply boolean default false)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog', 'public'
as $function$
declare
    v_actor uuid := auth.uid();
    v_phones text[];
    v_names text[];
    v_total integer;
    v_valid integer;
    v_unique integer;
    v_team integer;
    v_added integer;
begin
    if p_biz_id is null
       or not (coalesce(auth.role(), '') = 'service_role'
               or coalesce(public.finance_can_manage_business(v_actor, p_biz_id), false)) then
        raise exception 'CLIENT_CARD_FORBIDDEN' using errcode = '42501';
    end if;
    if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 3000 then
        raise exception 'CLIENT_IMPORT_BAD_ROWS' using errcode = '22023';
    end if;
    if coalesce(p_apply, false) then
        -- one load, merge or deletion of a business at a time
        perform pg_advisory_xact_lock(hashtextextended('business_client_merge:' || p_biz_id::text, 0));
    end if;

    with input as (
        select r.ord,
               public.normalize_booking_phone(left(r.item->>'phone', 60)) as phone,
               nullif(btrim(left(btrim(regexp_replace(coalesce(r.item->>'name', ''), '[[:cntrl:][:space:]]+', ' ', 'g')), 120)), '') as name
          from jsonb_array_elements(p_rows) with ordinality r(item, ord)
    ), uniq as (
        -- one row per phone: the first one that has a name
        select distinct on (i.phone) i.phone, i.name
          from input i
         where i.phone is not null
         order by i.phone, (i.name is null), i.ord
    ), team_ids as (
        select z.owner_id as id from public.businesses z where z.id = p_biz_id and z.owner_id is not null
        union
        select s.user_id from public.staff s where s.biz_id = p_biz_id and s.user_id is not null
        union
        select ur.user_id from public.user_roles ur join public.roles ro on ro.id = ur.role_id
         where ur.biz_id = p_biz_id and ro.key in ('owner', 'staff')
    ), team_phones as (
        select public.normalize_booking_phone(s.phone) as phone from public.staff s where s.biz_id = p_biz_id
        union
        select public.normalize_booking_phone(p.phone) from team_ids t join public.profiles p on p.id = t.id
    ), known as (
        select public.normalize_booking_phone(b.client_phone) as phone
          from public.bookings b
         where b.biz_id = p_biz_id and b.client_id is null
        union
        select c.phone_e164
          from public.business_clients c
         where c.biz_id = p_biz_id and c.client_id is null and c.anonymized_at is null
           and (c.imported_at is not null or c.merged_into_id is not null)
        union
        -- the confirmed phones of the account clients of this business
        select public.normalize_booking_phone(u.phone)
          from auth.users u
         where u.phone_confirmed_at is not null and u.deleted_at is null
           and u.id in (select b.client_id from public.bookings b where b.biz_id = p_biz_id and b.client_id is not null
                        union
                        select cvp.client_id from public.client_visit_packages cvp
                          join public.visit_package_plans pl on pl.id = cvp.plan_id
                         where pl.biz_id = p_biz_id and cvp.client_id is not null
                        union
                        select r.client_id from public.business_clients g
                          join public.business_clients r on r.id = g.merged_into_id
                         where g.biz_id = p_biz_id and g.anonymized_at is null and r.client_id is not null)
    ), sorted as (
        select u.phone, u.name,
               exists (select 1 from team_phones t where t.phone = u.phone) as team,
               exists (select 1 from known k where k.phone = u.phone) as known
          from uniq u
    )
    select (select count(*) from input),
           (select count(*) from input i where i.phone is not null),
           count(*),
           count(*) filter (where s.team),
           coalesce(array_agg(s.phone order by s.phone) filter (where not s.team and not s.known), '{}'::text[]),
           coalesce(array_agg(s.name order by s.phone) filter (where not s.team and not s.known), '{}'::text[])
      into v_total, v_valid, v_unique, v_team, v_phones, v_names
      from sorted s;
    v_added := cardinality(v_phones);

    if v_added > 0 and v_added + (select count(*) from public.business_clients c
                                   where c.biz_id = p_biz_id and c.imported_at is not null) > 20000 then
        raise exception 'CLIENT_IMPORT_LIMIT' using errcode = 'P0001';
    end if;

    if coalesce(p_apply, false) and v_added > 0 then
        insert into public.business_clients (biz_id, phone_e164, created_by, imported_name, imported_at)
        select p_biz_id, x.phone, v_actor, x.name, now()
          from unnest(v_phones, v_names) as x(phone, name)
        on conflict (biz_id, phone_e164) where client_id is null and phone_e164 is not null
        do update set imported_name = excluded.imported_name, imported_at = excluded.imported_at;
    end if;

    return jsonb_build_object(
        'total', v_total,
        'added', v_added,
        'existing', v_unique - v_team - v_added,
        'duplicates', v_valid - v_unique,
        'invalid', v_total - v_valid,
        'team', v_team);
end;
$function$;
revoke all on function public.business_clients_import(uuid, jsonb, boolean) from public, anon, authenticated, service_role;
grant execute on function public.business_clients_import(uuid, jsonb, boolean) to authenticated, service_role;
comment on function public.business_clients_import(uuid, jsonb, boolean) is
    'Loads the owner''s client list (names and phones) as guest cards; apply false counts only. Owner only.';

commit;

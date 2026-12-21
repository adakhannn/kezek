-- Rollback of audit A11 step 2: 20261231520000_retire_admin_manager_functions.sql (section 1, the 20 functions) and
-- 20261231520100_retire_admin_manager_policies.sql (sections 2 and 3, the 35 policies and the 7 policies of service_staff), exactly as
-- they were before. Generated on 21 December 2026 from a local database built from every migration up to 20261231510000 (functions from
-- supabase/generated/function-definitions.sql of that chain, policies from pg_policies). Not a migration: run it by hand, in one
-- transaction, only to undo those files (to undo only the policies, drop section 1); then
-- supabase migration repair --status reverted 20261231520100 20261231520000.
begin;
set local lock_timeout = '800ms';
set local statement_timeout = '60s';
set local search_path = pg_catalog, public;

-- 1. Functions as before 20261231520000.

-- private.booking_actor_role(uuid,uuid,uuid,uuid)
CREATE OR REPLACE FUNCTION private.booking_actor_role(p_actor uuid, p_biz uuid, p_branch uuid, p_client uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    select case
        when p_actor is null then 'system'
        when p_actor = p_client then 'client'
        when exists (select 1 from public.businesses b where b.id = p_biz and b.owner_id = p_actor) then 'owner'
        else coalesce(
            (select r.key from public.user_roles u join public.roles r on r.id = u.role_id
              where u.user_id = p_actor and u.biz_id = p_biz and r.key in ('owner', 'admin')
              order by case r.key when 'owner' then 1 when 'admin' then 2 else 3 end limit 1),
            case when exists (select 1 from public.branch_admins a where a.branch_id = p_branch and a.user_id = p_actor) then 'branch_admin'
                 when exists (select 1 from public.staff s where s.biz_id = p_biz and s.user_id = p_actor) then 'master'
                 when public.finance_is_platform_admin(p_actor) then 'platform' end,
            'system')
        end;
$function$
;

-- private.client_card_resolve(uuid,text)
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

    if o_ids is null and o_account is null then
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
             where ur.biz_id = p_biz_id and ro.key in ('owner', 'admin', 'staff')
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
$function$
;

-- private.client_chat_can_answer(uuid,uuid)
CREATE OR REPLACE FUNCTION private.client_chat_can_answer(p_actor uuid, p_biz uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    select p_actor is not null and p_biz is not null and (
           exists (select 1 from public.businesses b where b.id = p_biz and b.owner_id = p_actor)
        or exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
                    where ur.user_id = p_actor and ur.biz_id = p_biz and r.key in ('owner', 'admin'))
        or exists (select 1 from public.branch_admins a join public.branches b on b.id = a.branch_id
                    where a.user_id = p_actor and b.biz_id = p_biz and b.is_active));
$function$
;

-- private.day_off_manager_ids(uuid)
CREATE OR REPLACE FUNCTION private.day_off_manager_ids(p_biz uuid)
 RETURNS uuid[]
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    select coalesce(array_agg(distinct x.u order by x.u) filter (where x.u is not null), '{}')
    from (select b.owner_id as u from public.businesses b where b.id = p_biz
          union all
          select ur.user_id from public.user_roles ur join public.roles r on r.id = ur.role_id
          where ur.biz_id = p_biz and r.key in ('owner', 'admin')) x
$function$
;

-- private.is_business_team_member(uuid,uuid,text)
CREATE OR REPLACE FUNCTION private.is_business_team_member(p_biz_id uuid, p_client_id uuid, p_phone text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    select (p_client_id is not null and (
                exists (select 1 from public.businesses z where z.id = p_biz_id and z.owner_id = p_client_id)
                or exists (select 1 from public.staff s where s.biz_id = p_biz_id and s.user_id = p_client_id)
                or exists (select 1 from public.user_roles ur join public.roles ro on ro.id = ur.role_id
                            where ur.biz_id = p_biz_id and ur.user_id = p_client_id
                              and ro.key in ('owner', 'admin', 'staff'))))
        or private.is_business_team_phone(p_biz_id, p_phone);
$function$
;

-- private.is_business_team_phone(uuid,text)
CREATE OR REPLACE FUNCTION private.is_business_team_phone(p_biz_id uuid, p_phone text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    select p_phone is not null and (
        exists (select 1 from public.staff s
                 where s.biz_id = p_biz_id and public.normalize_booking_phone(s.phone) = p_phone)
        or exists (select 1
                     from (select z.owner_id as id from public.businesses z where z.id = p_biz_id
                           union select s.user_id from public.staff s where s.biz_id = p_biz_id
                           union select ur.user_id from public.user_roles ur join public.roles ro on ro.id = ur.role_id
                                  where ur.biz_id = p_biz_id and ro.key in ('owner', 'admin', 'staff')) team
                     join public.profiles p on p.id = team.id
                    where public.normalize_booking_phone(p.phone) = p_phone));
$function$
;

-- private.report_client_keys(uuid)
CREATE OR REPLACE FUNCTION private.report_client_keys(p_biz_id uuid)
 RETURNS TABLE(booking_id uuid, client_key text, account_id uuid)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    with merged_phone as (
        select g.phone_e164 as phone, r.client_id as root_account, r.phone_e164 as root_phone
          from public.business_clients g
          join public.business_clients r on r.id = g.merged_into_id
         where g.biz_id = p_biz_id and g.client_id is null and g.anonymized_at is null
           and g.merged_into_id is not null and g.phone_e164 is not null
    ), acc as (
        select b.client_id as id from public.bookings b where b.biz_id = p_biz_id and b.client_id is not null
        union
        select cvp.client_id from public.client_visit_packages cvp
          join public.visit_package_plans pl on pl.id = cvp.plan_id
         where pl.biz_id = p_biz_id and cvp.client_id is not null
        union
        select mp.root_account from merged_phone mp where mp.root_account is not null
    ), acc_phone as (
        select a.id,
               case when u.phone_confirmed_at is not null and u.deleted_at is null
                    then public.normalize_booking_phone(u.phone) end as phone
          from acc a
          left join auth.users u on u.id = a.id
    ), phone_owner as (
        select distinct on (c.phone) c.phone, c.id
          from acc_phone c
         where c.phone is not null
         order by c.phone, c.id
    ), base as (
        select b.id, b.client_id,
               case when b.client_id is null then public.normalize_booking_phone(b.client_phone) end as guest_phone
          from public.bookings b
         where b.biz_id = p_biz_id
    ), routed as (
        select x.id, x.client_id, mp.root_account,
               case when x.client_id is null then coalesce(mp.root_phone, x.guest_phone) end as guest_phone
          from base x
          left join merged_phone mp on x.client_id is null and mp.phone = x.guest_phone
    ), keyed as (
        select x.id, coalesce(x.client_id, x.root_account, po.id) as account_id, x.guest_phone
          from routed x
          left join phone_owner po on x.client_id is null and x.root_account is null and po.phone = x.guest_phone
    ), team_ids as (
        select z.owner_id as id from public.businesses z where z.id = p_biz_id and z.owner_id is not null
        union
        select s.user_id from public.staff s where s.biz_id = p_biz_id and s.user_id is not null
        union
        select ur.user_id from public.user_roles ur join public.roles ro on ro.id = ur.role_id
         where ur.biz_id = p_biz_id and ro.key in ('owner', 'admin', 'staff')
    ), team_phones as (
        select x.phone
          from (select public.normalize_booking_phone(s.phone) as phone from public.staff s where s.biz_id = p_biz_id
                union
                select public.normalize_booking_phone(p.phone) from team_ids t join public.profiles p on p.id = t.id) x
         where x.phone is not null
    )
    select k.id,
           case when k.account_id is not null then 'a:' || k.account_id::text else 'p:' || k.guest_phone end,
           k.account_id
      from keyed k
      left join acc_phone ap on ap.id = k.account_id
     where (k.account_id is not null or k.guest_phone is not null)
       and not (k.account_id is not null and exists (select 1 from team_ids t where t.id = k.account_id))
       and not exists (select 1 from team_phones tp
                        where tp.phone = case when k.account_id is not null then ap.phone else k.guest_phone end);
$function$
;

-- private.staff_removal_guard()
CREATE OR REPLACE FUNCTION private.staff_removal_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
begin
    if (exists (select 1 from public.businesses b where b.id = old.biz_id and b.owner_id = old.user_id)
        or exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
                    where ur.user_id = old.user_id and ur.biz_id = old.biz_id and r.key in ('owner', 'admin'))
        or exists (select 1 from public.branch_admins ba join public.branches b on b.id = ba.branch_id
                    where ba.user_id = old.user_id and b.biz_id = old.biz_id))
       and not (public.is_super_admin()
        or exists (select 1 from public.businesses b where b.id = old.biz_id and b.owner_id = auth.uid())
        or public.has_role('owner', old.biz_id)) then
        raise exception using errcode = '42501', message = 'STAFF_REMOVAL_OWNER_ONLY';
    end if;
    return new;
end;
$function$
;

-- private.staff_rights_follow_card()
CREATE OR REPLACE FUNCTION private.staff_rights_follow_card()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
begin
    if old.user_id is null or not coalesce(old.is_active, false) then
        return null;
    end if;
    if tg_op = 'UPDATE' and new.user_id is not distinct from old.user_id
       and new.biz_id is not distinct from old.biz_id and coalesce(new.is_active, false) then
        return null;
    end if;
    -- 20261231300000: and the administrator, with the links that still wait for them. Only the second lock of
    -- private.administrators_lock: the deletion of an account holds the first one while it closes the cards.
    perform pg_advisory_xact_lock(hashtextextended('administrators:' || old.biz_id::text, 0));
    update public.business_admin_invitations set status = 'cancelled' where biz_id = old.biz_id and target_user_id = old.user_id and status = 'pending';
    delete from public.business_admins where biz_id = old.biz_id and user_id = old.user_id;
    delete from public.branch_admins ba using public.branches b
     where b.id = ba.branch_id and b.biz_id = old.biz_id and ba.user_id = old.user_id;
    delete from public.user_roles ur using public.roles r
     where r.id = ur.role_id and ur.user_id = old.user_id and ur.biz_id = old.biz_id
       and (r.key = 'staff' or r.key = 'admin'
            and not exists (select 1 from public.businesses b where b.id = old.biz_id and b.owner_id = old.user_id)
            and not exists (select 1 from public.user_roles o join public.roles k on k.id = o.role_id
                             where o.user_id = old.user_id and o.biz_id = old.biz_id and k.key = 'owner'));
    return null;
end;
$function$
;

-- private.team_recipient_allowed(uuid,text,uuid,uuid)
CREATE OR REPLACE FUNCTION private.team_recipient_allowed(p_user_id uuid, p_access text, p_biz_id uuid, p_branch_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    select exists (select 1 from public.businesses z where z.id = p_biz_id and z.owner_id = p_user_id)
        or exists (select 1 from public.user_roles u join public.roles k on k.id = u.role_id
            where u.user_id = p_user_id and u.biz_id = p_biz_id and k.key in ('owner', 'admin'))
        or (p_access = 'desk' and exists (select 1 from public.branch_admins a where a.user_id = p_user_id and a.branch_id = p_branch_id))
        or (p_access = 'staff' and exists (select 1 from public.staff s where s.user_id = p_user_id and s.biz_id = p_biz_id and s.is_active is not false));
$function$
;

-- public.booking_cancel_request_notice(uuid)
CREATE OR REPLACE FUNCTION public.booking_cancel_request_notice(p_event_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    select jsonb_build_object('staff_name', private.booking_actor_name(r.requested_by, r.biz_id), 'reason_code', r.reason_code, 'reason_text', r.reason_text,
        'recipients', case when o.event_type = 'cancel_request_declined' then case when r.requested_by is null then '[]'::jsonb else jsonb_build_array(r.requested_by) end
            else coalesce((select jsonb_agg(distinct p.id) from (
                select z.owner_id as id from public.businesses z where z.id = r.biz_id
                union all select u.user_id from public.user_roles u join public.roles k on k.id = u.role_id
                    where u.biz_id = r.biz_id and k.key in ('owner', 'admin')
                union all select a.user_id from public.branch_admins a where a.branch_id = b.branch_id) p
                where p.id is not null and p.id is distinct from r.requested_by), '[]'::jsonb) end)
      from public.booking_notification_outbox o
      join public.bookings b on b.id = o.booking_id
      join lateral (select q.* from public.booking_cancel_requests q where q.booking_id = o.booking_id order by q.created_at desc limit 1) r on true
     where o.id = p_event_id and private.booking_cancel_open(b)
       and r.status = case o.event_type when 'cancel_request' then 'open' when 'cancel_request_declined' then 'declined' end;
$function$
;

-- public.booking_move_notice(uuid)
CREATE OR REPLACE FUNCTION public.booking_move_notice(p_booking_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_booking public.bookings;
    v_last public.booking_events;
    v_step public.booking_events;
    v_old_start timestamptz;
    v_old_staff uuid;
begin
    select * into v_booking from public.bookings where id = p_booking_id and status = 'confirmed';
    if not found then return null; end if;
    select e.* into v_last from public.booking_events e
     where e.booking_id = p_booking_id and e.notification_revision = v_booking.notification_revision
       and e.kind in ('moved', 'staff_changed') and e.reason_code is not null
     order by e.created_at desc limit 1;
    if not found then return null; end if;
    v_old_start := coalesce(v_last.old_start_at, v_booking.start_at);
    v_old_staff := coalesce(v_last.old_staff_id, v_booking.staff_id);
    v_step := v_last;
    loop
        -- The move before, when its message never reached the client: they still know the place it started from.
        select e.* into v_step from public.booking_events e
          join public.booking_notification_outbox o on o.booking_id = e.booking_id and o.booking_revision = e.notification_revision and o.event_type = 'confirm'
         where e.booking_id = p_booking_id and e.notification_revision = v_step.notification_revision - 1
           and e.kind in ('moved', 'staff_changed') and e.reason_code is not null and not coalesce(e.client_told, false)
           and not private.booking_client_heard(o.id, v_booking.client_id);
        exit when not found;
        v_old_start := coalesce(v_step.old_start_at, v_old_start);
        v_old_staff := coalesce(v_step.old_staff_id, v_old_staff);
    end loop;
    if v_old_start = v_booking.start_at and v_old_staff = v_booking.staff_id then return null; end if;
    return jsonb_build_object('old_start_at', v_old_start, 'old_end_at', v_old_start + (v_booking.end_at - v_booking.start_at),
        'start_at', v_booking.start_at, 'end_at', v_booking.end_at, 'staff_changed', v_old_staff is distinct from v_booking.staff_id,
        'old_staff_name', (select s.full_name from public.staff s where s.id = v_old_staff),
        'new_staff_name', (select s.full_name from public.staff s where s.id = v_booking.staff_id),
        'reason_code', v_last.reason_code, 'reason_text', v_last.reason_text, 'client_told', coalesce(v_last.client_told, false),
        'actor_id', v_last.actor_id, 'actor_role', v_last.actor_role, 'actor_name', private.booking_actor_name(v_last.actor_id, v_last.biz_id),
        -- Their account, or the contacts of the card when they have none. The new master is the booking's own.
        'old_master', case when v_old_staff is distinct from v_booking.staff_id then (
            select jsonb_build_object('user_id', s.user_id, 'full_name', s.full_name, 'email', s.email) from public.staff s where s.id = v_old_staff and s.is_active) end,
        'manager_ids', coalesce((select jsonb_agg(distinct p.id) from (
            select z.owner_id as id from public.businesses z where z.id = v_booking.biz_id
            union all select u.user_id from public.user_roles u join public.roles k on k.id = u.role_id
                where u.biz_id = v_booking.biz_id and k.key in ('owner', 'admin')
            union all select a.user_id from public.branch_admins a where a.branch_id = v_booking.branch_id) p where p.id is not null), '[]'::jsonb));
end;
$function$
;

-- public.branch_admins_effective(uuid)
CREATE OR REPLACE FUNCTION public.branch_admins_effective(p_branch_id uuid)
 RETURNS TABLE(user_id uuid, source text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
    v_biz_id uuid;
BEGIN
    -- Получаем biz_id филиала
    SELECT biz_id INTO v_biz_id
    FROM branches
    WHERE id = p_branch_id;
    
    IF v_biz_id IS NULL THEN
        RETURN;
    END IF;
    
    -- Возвращаем UNION всех администраторов:
    -- 1. Владелец бизнеса
    RETURN QUERY
    SELECT 
        b.owner_id as user_id,
        'owner'::text as source
    FROM businesses b
    WHERE b.id = v_biz_id
      AND b.owner_id IS NOT NULL;
    
    -- 2. Администраторы бизнеса (через user_roles с ролью 'admin')
    RETURN QUERY
    SELECT DISTINCT
        ur.user_id,
        'biz_admin'::text as source
    FROM user_roles ur
    JOIN roles r ON ur.role_id = r.id
    WHERE ur.biz_id = v_biz_id
      AND r.key = 'admin';
    
    -- 3. Явные администраторы филиала
    RETURN QUERY
    SELECT 
        ba.user_id,
        'branch_admin'::text as source
    FROM branch_admins ba
    WHERE ba.branch_id = p_branch_id;
    
END;
$function$
;

-- public.business_clients_page(uuid,text,text,integer,integer)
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
         where ur.biz_id = p_biz_id and ro.key in ('owner', 'admin', 'staff')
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
$function$
;

-- public.business_sections_for_member(uuid,uuid,uuid)
CREATE OR REPLACE FUNCTION public.business_sections_for_member(p_actor uuid, p_biz uuid DEFAULT NULL::uuid, p_staff uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_biz uuid := p_biz; v_edit boolean;
begin
    if p_staff is not null then
        select st.biz_id into v_biz from public.staff st
         where st.id = p_staff and st.user_id = p_actor and st.is_active and (p_biz is null or st.biz_id = p_biz);
    end if;
    if p_actor is null or v_biz is null then
        raise exception using errcode = '42501', message = 'SECTION_FORBIDDEN';
    end if;
    v_edit := private.business_section_can_edit(v_biz, p_actor);
    if not v_edit
       and not exists (select 1 from public.staff st where st.biz_id = v_biz and st.user_id = p_actor and st.is_active)
       and not exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
                        where ur.user_id = p_actor and ur.biz_id = v_biz and r.key in ('owner', 'admin'))
       and not exists (select 1 from public.branch_admins ba join public.branches b on b.id = ba.branch_id
                        where ba.user_id = p_actor and b.biz_id = v_biz) then
        raise exception using errcode = '42501', message = 'SECTION_FORBIDDEN';
    end if;
    return jsonb_build_object('biz_id', v_biz, 'can_edit', v_edit, 'rows', coalesce((
        select jsonb_agg(jsonb_build_object('section', s.section, 'is_on', s.is_on) order by s.section)
          from public.business_sections s where s.biz_id = v_biz), '[]'::jsonb));
end;
$function$
;

-- public.compute_staff_rankings(text,date,boolean,uuid)
CREATE OR REPLACE FUNCTION public.compute_staff_rankings(p_kind text, p_start date, p_force boolean DEFAULT false, p_actor uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_end date;
    v_from timestamptz;
    v_to timestamptz;
    v_cfg public.ranking_config;
    v_min integer;
    v_groups integer;
    v_published integer;
    v_rows integer;
    v_notified jsonb := '[]'::jsonb;
begin
    if p_kind is null or p_kind not in ('month', 'year') or p_start is null
       or (p_kind = 'month' and p_start <> date_trunc('month', p_start)::date)
       or (p_kind = 'year' and p_start <> date_trunc('year', p_start)::date) then
        raise exception using errcode = '22023', message = 'INVALID_RANKING_PERIOD';
    end if;
    v_end := (p_start + case when p_kind = 'month' then interval '1 month' else interval '1 year' end)::date;
    if v_end > (now() at time zone 'Asia/Bishkek')::date then
        raise exception using errcode = '22023', message = 'RANKING_PERIOD_NOT_FINISHED';
    end if;
    v_from := p_start::timestamp at time zone 'Asia/Bishkek';
    v_to := v_end::timestamp at time zone 'Asia/Bishkek';

    -- One computation of a period at a time; the second caller sees the frozen snapshot.
    perform pg_advisory_xact_lock(hashtextextended('staff_rankings:' || p_kind || ':' || p_start::text, 0));

    if exists (select 1 from public.staff_ranking_periods where period_kind = p_kind and period_start = p_start) then
        if not coalesce(p_force, false) then
            select count(*)::integer, (count(*) filter (where published))::integer into v_groups, v_published
              from public.staff_ranking_groups where period_kind = p_kind and period_start = p_start;
            select count(*)::integer into v_rows
              from public.staff_rankings where period_kind = p_kind and period_start = p_start;
            return jsonb_build_object('status', 'frozen', 'period_kind', p_kind, 'period_start', p_start,
                'groups', v_groups, 'published', v_published, 'rows', v_rows);
        end if;
        -- A forced recompute keeps notified_at of places that stay the same (master, group and place):
        -- those masters were told already and must not get the push again.
        select coalesce(jsonb_agg(jsonb_build_object('city', city, 'specialty_id', specialty_id, 'staff_id', staff_id,
                   'place', place, 'notified_at', notified_at)), '[]'::jsonb)
          into v_notified
          from public.staff_rankings
         where period_kind = p_kind and period_start = p_start and notified_at is not null;
        delete from public.staff_ranking_periods where period_kind = p_kind and period_start = p_start;
    end if;

    select * into v_cfg from public.ranking_config limit 1;
    if not found then
        raise exception using errcode = 'P0001', message = 'RANKING_CONFIG_MISSING';
    end if;

    -- Periods before the rankings started are not computed unless the super-admin forces it.
    if not coalesce(p_force, false)
       and ((p_kind = 'month' and p_start < v_cfg.starts_from) or (p_kind = 'year' and v_end <= v_cfg.starts_from)) then
        return jsonb_build_object('status', 'not_started', 'period_kind', p_kind, 'period_start', p_start,
            'starts_from', v_cfg.starts_from, 'groups', 0, 'published', 0, 'rows', 0);
    end if;
    v_min := case when p_kind = 'month' then v_cfg.month_min_reviews else v_cfg.year_min_reviews end;

    insert into public.staff_ranking_periods (period_kind, period_start, computed_by, config)
    values (p_kind, p_start, p_actor, to_jsonb(v_cfg) - 'id' - 'updated_at' - 'updated_by');

    with bookable as (
        select unnest(public.public_bookable_business_ids()) as id
    ), counted as (
        -- The author: the account, else the phone of a guest review (docs/REVIEW_REQUESTS.md).
        select r.id as review_id, coalesce(r.client_id::text, 'guest:' || r.guest_phone) as author, r.rating, r.created_at,
               b.id as booking_id, b.service_id, b.staff_id, s.biz_id, br.city,
               date_trunc('month', r.created_at at time zone 'Asia/Bishkek') as review_month
          from public.reviews r
          join public.bookings b on b.id = r.booking_id and b.status = 'paid'
          join public.staff s on s.id = b.staff_id and s.is_active is true and s.ranking_opt_in
          join public.businesses z on z.id = s.biz_id and z.id = b.biz_id and z.is_approved is true and not z.ranking_opt_out
          join public.branches br on br.id = b.branch_id and br.city is not null
         where r.created_at >= v_from and r.created_at < v_to
           and z.id in (select id from bookable)
           and r.client_id is distinct from z.owner_id
           and not exists (select 1 from public.staff s2 where s2.biz_id = z.id and s2.user_id = r.client_id)
           -- Team roles only: a client role row (desk bookings, an ex-master, a client the admin added)
           -- is a real client whose review counts.
           and not exists (select 1 from public.user_roles ur join public.roles ro on ro.id = ur.role_id
                            where ur.biz_id = z.id and ur.user_id = r.client_id
                              and ro.key in ('owner', 'admin', 'staff'))
           -- A guest review from a team phone does not count either.
           and (r.client_id is not null or not private.is_business_team_phone(z.id, r.guest_phone))
           -- A guest review counts only for a booking the guest made online (not a phone typed at the desk).
           and (r.client_id is not null or b.source = 'guest')
    ), with_specialty as (
        select c.*, sv.specialty_id
          from counted c
          join lateral (
            select distinct s3.specialty_id
              from public.services s3
             where s3.specialty_id is not null
               and (s3.id = c.service_id
                    or s3.id in (select bs.service_id from public.booking_services bs where bs.booking_id = c.booking_id))
          ) sv on true
    ), dedup as (
        select distinct on (author, staff_id, city, specialty_id, review_month) *
          from with_specialty
         order by author, staff_id, city, specialty_id, review_month, created_at desc, review_id desc
    ), group_mean as (
        select city, specialty_id, avg(rating)::numeric as m, count(*)::integer as n
          from dedup group by city, specialty_id
    ), per_staff as (
        select d.city, d.specialty_id, d.staff_id, d.biz_id, count(*)::integer as n, sum(d.rating)::numeric as total
          from dedup d group by d.city, d.specialty_id, d.staff_id, d.biz_id
    ), eligible as (
        select p.*, round((v_cfg.prior_weight * g.m + p.total) / (v_cfg.prior_weight + p.n), 3) as review_score
          from per_staff p
          join group_mean g on g.city = p.city and g.specialty_id = p.specialty_id
         where p.n >= v_min
    ), period_clients as (
        -- Paid visits in the period of every master with counted reviews; the business's own team (owner,
        -- masters, owner/admin/staff roles) is left out as for reviews. Identity: client_id, as the
        -- loyalty part of the work index (guests without an account are not counted).
        select b.staff_id, b.client_id, min(b.start_at) as first_visit, count(*)::integer as visits
          from public.bookings b
          join public.staff s on s.id = b.staff_id
          join public.businesses z on z.id = s.biz_id
         where b.staff_id in (select staff_id from per_staff)
           and b.status = 'paid' and b.client_id is not null
           and b.start_at >= v_from and b.start_at < v_to
           and b.client_id is distinct from z.owner_id
           and not exists (select 1 from public.staff s2 where s2.biz_id = z.id and s2.user_id = b.client_id)
           and not exists (select 1 from public.user_roles ur join public.roles ro on ro.id = ur.role_id
                            where ur.biz_id = z.id and ur.user_id = b.client_id
                              and ro.key in ('owner', 'admin', 'staff'))
         group by b.staff_id, b.client_id
    ), master_returning as (
        -- A client returns: two or more paid visits in the period, or a paid visit with the same master in
        -- the 365 days before the first visit of the period.
        select pc.staff_id, count(*)::integer as clients_n,
               (count(*) filter (where pc.visits >= 2 or exists (
                    select 1 from public.bookings e
                     where e.staff_id = pc.staff_id and e.client_id = pc.client_id and e.status = 'paid'
                       and e.start_at >= pc.first_visit - interval '365 days' and e.start_at < pc.first_visit)))::integer as returning_n
          from period_clients pc
         group by pc.staff_id
    ), group_returning as (
        -- m_r: the pooled share of returning clients of the masters of the city and specialty.
        select p.city, p.specialty_id,
               sum(coalesce(mr.returning_n, 0))::numeric / nullif(sum(coalesce(mr.clients_n, 0)), 0) as m_r
          from (select distinct city, specialty_id, staff_id from per_staff) p
          left join master_returning mr on mr.staff_id = p.staff_id
         group by p.city, p.specialty_id
    ), scored as (
        select e.*, coalesce(mr.clients_n, 0) as clients_n, coalesce(mr.returning_n, 0) as returning_n,
               case when coalesce(mr.clients_n, 0) > 0 then round(mr.returning_n::numeric / mr.clients_n, 4) end as returning_share,
               (10 * coalesce(gr.m_r, 0) + coalesce(mr.returning_n, 0)) / (10 + coalesce(mr.clients_n, 0)) as smoothed_share
          from eligible e
          left join master_returning mr on mr.staff_id = e.staff_id
          left join group_returning gr on gr.city = e.city and gr.specialty_id = e.specialty_id
    ), final as (
        -- Score on the 1-5 scale: reviews and the smoothed returning share mapped to 1 + 4·share.
        select s.*, round((1 - v_cfg.returning_weight) * s.review_score
                          + v_cfg.returning_weight * (1 + 4 * s.smoothed_share), 3) as score
          from scored s
    ), ranked as (
        select f.*,
               row_number() over (partition by f.city, f.specialty_id
                                  order by f.score desc, f.n desc, f.returning_share desc nulls last, f.staff_id) as place,
               count(*) over (partition by f.city, f.specialty_id) as participants
          from final f
    ), groups as (
        select g.city, g.specialty_id, g.n as reviews_count,
               coalesce((select max(r.participants) from ranked r where r.city = g.city and r.specialty_id = g.specialty_id), 0)::integer as participants
          from group_mean g
    ), saved_groups as (
        -- A data-modifying CTE runs once and to completion whether or not it is read.
        insert into public.staff_ranking_groups (period_kind, period_start, city, specialty_id, participants, reviews_count, published)
        select p_kind, p_start, g.city, g.specialty_id, g.participants, g.reviews_count, g.participants >= v_cfg.min_participants
          from groups g
        returning 1
    )
    insert into public.staff_rankings (period_kind, period_start, city, specialty_id, staff_id, biz_id, place, score, reviews_count,
                                       returning_share, clients_count, returning_count)
    select p_kind, p_start, r.city, r.specialty_id, r.staff_id, r.biz_id, r.place, r.score, r.n,
           r.returning_share, r.clients_n, r.returning_n
      from ranked r
      join groups g on g.city = r.city and g.specialty_id = r.specialty_id
     where g.participants >= v_cfg.min_participants
       and r.place <= v_cfg.top_size;

    update public.staff_rankings r
       set notified_at = (p->>'notified_at')::timestamptz
      from jsonb_array_elements(v_notified) p
     where r.period_kind = p_kind and r.period_start = p_start
       and r.city = p->>'city' and r.specialty_id = (p->>'specialty_id')::uuid
       and r.staff_id = (p->>'staff_id')::uuid and r.place = (p->>'place')::integer;

    select count(*)::integer, (count(*) filter (where published))::integer into v_groups, v_published
      from public.staff_ranking_groups where period_kind = p_kind and period_start = p_start;
    select count(*)::integer into v_rows
      from public.staff_rankings where period_kind = p_kind and period_start = p_start;

    return jsonb_build_object('status', 'computed', 'period_kind', p_kind, 'period_start', p_start,
        'groups', v_groups, 'published', v_published, 'rows', v_rows);
end;
$function$
;

-- public.finance_can_manage_business(uuid,uuid)
CREATE OR REPLACE FUNCTION public.finance_can_manage_business(p_actor_id uuid, p_biz_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    select p_actor_id is not null and (
        exists(select 1 from public.businesses b where b.id=p_biz_id and b.owner_id=p_actor_id)
        or exists(select 1 from public.user_roles u join public.roles r on r.id=u.role_id
            where u.user_id=p_actor_id and u.biz_id=p_biz_id and r.key in ('owner','admin'))
        or public.finance_is_platform_admin(p_actor_id)
    );
$function$
;

-- public.has_branch_admin(uuid)
CREATE OR REPLACE FUNCTION public.has_branch_admin(p_branch_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
    select exists (select 1 from public.businesses bb join public.branches br on br.biz_id = bb.id where br.id = p_branch_id and bb.owner_id = auth.uid())
        or exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id join public.branches br on br.id = p_branch_id
                    where ur.user_id = auth.uid() and r.key = 'admin' and ur.biz_id = br.biz_id)
        or exists (select 1 from public.branch_admins ba join public.branches br on br.id = ba.branch_id
                    where ba.branch_id = p_branch_id and ba.user_id = auth.uid() and br.is_active);
$function$
;

-- public.members_of_biz(uuid)
CREATE OR REPLACE FUNCTION public.members_of_biz(p_biz_id uuid)
 RETURNS TABLE(user_id uuid, email text, phone text, full_name text, roles text[])
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  -- доступ: глобальный супер или владелец/админ конкретного бизнеса
  if not ( public.is_super_admin()
           or public.has_role('owner'::text, p_biz_id)
           or public.has_role('admin'::text, p_biz_id) ) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;

  return query
  select
    u.user_id,
    u.email::text,
    u.phone::text,
    u.full_name::text,
    array_agg(distinct u.role_key order by u.role_key)::text[] as roles
  from public.user_roles_with_user u
  where u.biz_id = p_biz_id
  group by u.user_id, u.email, u.phone, u.full_name
  order by coalesce(u.full_name, u.email::text, u.phone, u.user_id::text);
end;
$function$
;

-- public.schedule_actor_can_manage(uuid,uuid)
CREATE OR REPLACE FUNCTION public.schedule_actor_can_manage(p_actor uuid, p_biz uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
    select p_actor is not null and (
        exists(select 1 from public.businesses where id=p_biz and owner_id=p_actor)
        or exists(select 1 from public.user_roles ur join public.roles r on r.id=ur.role_id
                  where ur.user_id=p_actor and (r.key='super_admin' or (ur.biz_id=p_biz and r.key in ('owner','admin'))))
    );
$function$
;

-- 2. Policies as before 20261231520100.

alter policy "Biz owners/admins/managers can manage branch promotions" on public.branch_promotions
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin()))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin()));

alter policy "Business owners and managers can delete branch working hours" on public.branch_working_hours
  using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = branch_working_hours.biz_id) AND ((b.owner_id = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
           FROM (user_roles ur
             JOIN roles r ON ((ur.role_id = r.id)))
          WHERE ((ur.biz_id = b.id) AND (ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'manager'::text]))))))))));

alter policy "Business owners and managers can insert branch working hours" on public.branch_working_hours
  with check ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = branch_working_hours.biz_id) AND ((b.owner_id = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
           FROM (user_roles ur
             JOIN roles r ON ((ur.role_id = r.id)))
          WHERE ((ur.biz_id = b.id) AND (ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'manager'::text]))))))))));

alter policy "Business owners and managers can select branch working hours" on public.branch_working_hours
  using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = branch_working_hours.biz_id) AND ((b.owner_id = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
           FROM (user_roles ur
             JOIN roles r ON ((ur.role_id = r.id)))
          WHERE ((ur.biz_id = b.id) AND (ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'manager'::text]))))))))));

alter policy "Business owners and managers can update branch working hours" on public.branch_working_hours
  using ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = branch_working_hours.biz_id) AND ((b.owner_id = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
           FROM (user_roles ur
             JOIN roles r ON ((ur.role_id = r.id)))
          WHERE ((ur.biz_id = b.id) AND (ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'manager'::text]))))))))))
  with check ((EXISTS ( SELECT 1
   FROM businesses b
  WHERE ((b.id = branch_working_hours.biz_id) AND ((b.owner_id = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
           FROM (user_roles ur
             JOIN roles r ON ((ur.role_id = r.id)))
          WHERE ((ur.biz_id = b.id) AND (ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'manager'::text]))))))))));

alter policy "Business managers can view business_daily_stats" on public.business_daily_stats
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin()));

alter policy "Business managers can view business_hourly_load" on public.business_hourly_load
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin()));

alter policy "Biz owners/admins/managers can view promotion usage" on public.client_promotion_usage
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin()));

alter policy "Biz owners/admins/managers can view referrals" on public.client_referrals
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin()));

alter policy "Biz can view visit package uses" on public.client_visit_package_uses
  using (((EXISTS ( SELECT 1
   FROM (client_visit_packages cvp
     JOIN visit_package_plans p ON ((p.id = cvp.plan_id)))
  WHERE ((cvp.id = client_visit_package_uses.client_visit_package_id) AND (p.biz_id IN ( SELECT ur.biz_id
           FROM (user_roles ur
             JOIN roles r ON ((ur.role_id = r.id)))
          WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text])))))))) OR is_super_admin()));

alter policy "Biz can manage client visit packages" on public.client_visit_packages
  using (((EXISTS ( SELECT 1
   FROM visit_package_plans p
  WHERE ((p.id = client_visit_packages.plan_id) AND (p.biz_id IN ( SELECT ur.biz_id
           FROM (user_roles ur
             JOIN roles r ON ((ur.role_id = r.id)))
          WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text])))))))) OR is_super_admin()))
  with check (((EXISTS ( SELECT 1
   FROM visit_package_plans p
  WHERE ((p.id = client_visit_packages.plan_id) AND (p.biz_id IN ( SELECT ur.biz_id
           FROM (user_roles ur
             JOIN roles r ON ((ur.role_id = r.id)))
          WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text])))))))) OR is_super_admin()));

alter policy "Managers can view audit log for their biz" on public.finance_settings_audit_log
  using ((EXISTS ( SELECT 1
   FROM user_roles_with_user ur
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (ur.biz_id = finance_settings_audit_log.biz_id) AND (ur.role_key = ANY (ARRAY['owner'::text, 'manager'::text]))))));

alter policy "Business managers can manage staff_branch_assignments" on public.staff_branch_assignments
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin()))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin()));

alter policy "Business managers can manage staff_schedule_rules" on public.staff_schedule_rules
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin()))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin()));

alter policy "Business owners can manage staff shift items" on public.staff_shift_items
  using (((EXISTS ( SELECT 1
   FROM (((staff_shifts sh
     JOIN staff s ON ((s.id = sh.staff_id)))
     JOIN user_roles ur ON ((ur.biz_id = s.biz_id)))
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((sh.id = staff_shift_items.shift_id) AND (ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin()))
  with check (((EXISTS ( SELECT 1
   FROM (((staff_shifts sh
     JOIN staff s ON ((s.id = sh.staff_id)))
     JOIN user_roles ur ON ((ur.biz_id = s.biz_id)))
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((sh.id = staff_shift_items.shift_id) AND (ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin()));

alter policy "Business owners can manage staff shifts" on public.staff_shifts
  using (((EXISTS ( SELECT 1
   FROM ((staff s
     JOIN user_roles ur ON ((ur.biz_id = s.biz_id)))
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((s.id = staff_shifts.staff_id) AND (ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin()))
  with check (((EXISTS ( SELECT 1
   FROM ((staff s
     JOIN user_roles ur ON ((ur.biz_id = s.biz_id)))
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((s.id = staff_shifts.staff_id) AND (ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin()));

alter policy "Business managers can manage staff_time_off" on public.staff_time_off
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin()))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin()));

alter policy "staff_time_off_requests_select_owner" on public.staff_time_off_requests
  using ((biz_id IN ( SELECT b.id
   FROM businesses b
  WHERE (b.owner_id = ( SELECT auth.uid() AS uid))
UNION ALL
 SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((r.id = ur.role_id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text]))))));

alter policy "Biz owners/admins/managers can manage visit package plans" on public.visit_package_plans
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin()))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin()));

alter policy "manage working hours by role" on public.working_hours
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (has_role(( SELECT auth.uid() AS uid), biz_id, 'owner'::text) OR has_role(( SELECT auth.uid() AS uid), biz_id, 'admin'::text) OR has_role(( SELECT auth.uid() AS uid), biz_id, 'manager'::text))))
  with check (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (has_role(( SELECT auth.uid() AS uid), biz_id, 'owner'::text) OR has_role(( SELECT auth.uid() AS uid), biz_id, 'admin'::text) OR has_role(( SELECT auth.uid() AS uid), biz_id, 'manager'::text))));

alter policy "manage working_hours by role" on public.working_hours
  using ((has_role('owner'::text, biz_id) OR has_role('admin'::text, biz_id) OR has_role('manager'::text, biz_id) OR has_role('super_admin'::text, NULL::uuid)))
  with check ((has_role('owner'::text, biz_id) OR has_role('admin'::text, biz_id) OR has_role('manager'::text, biz_id) OR has_role('super_admin'::text, NULL::uuid)));

alter policy "Business owners can manage own branches" on public.branches
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin()))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin()));

alter policy "Business owners can view own branches" on public.branches
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin()));

alter policy "manage branches by role" on public.branches
  using ((has_role('owner'::text, biz_id) OR has_role('admin'::text, biz_id) OR has_role('manager'::text, biz_id) OR has_role('super_admin'::text, NULL::uuid)))
  with check ((has_role('owner'::text, biz_id) OR has_role('admin'::text, biz_id) OR has_role('manager'::text, biz_id) OR has_role('super_admin'::text, NULL::uuid)));

alter policy "Business owners can manage own services" on public.services
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin()))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin()));

alter policy "Business owners can view own services" on public.services
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin()));

alter policy "manage services by role" on public.services
  using ((has_role('owner'::text, biz_id) OR has_role('admin'::text, biz_id) OR has_role('manager'::text, biz_id) OR has_role('super_admin'::text, NULL::uuid)))
  with check ((has_role('owner'::text, biz_id) OR has_role('admin'::text, biz_id) OR has_role('manager'::text, biz_id) OR has_role('super_admin'::text, NULL::uuid)));

alter policy "Business owners can manage own staff" on public.staff
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin()))
  with check (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin()));

alter policy "Business owners can view own staff" on public.staff
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin()));

alter policy "manage staff by role" on public.staff
  using ((has_role('owner'::text, biz_id) OR has_role('admin'::text, biz_id) OR has_role('manager'::text, biz_id) OR has_role('super_admin'::text, NULL::uuid)))
  with check ((has_role('owner'::text, biz_id) OR has_role('admin'::text, biz_id) OR has_role('manager'::text, biz_id) OR has_role('super_admin'::text, NULL::uuid)));

alter policy "user_roles_manage_by_biz_admin" on public.user_roles
  using ((has_role('owner'::text, biz_id) OR has_role('admin'::text, biz_id)))
  with check ((has_role('owner'::text, biz_id) OR has_role('admin'::text, biz_id)));

alter policy "Business owners can view own businesses" on public.businesses
  using (((owner_id = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (ur.biz_id = businesses.id) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin()));

alter policy "manage businesses by role" on public.businesses
  using ((has_role('owner'::text, id) OR has_role('admin'::text, id) OR has_role('manager'::text, id) OR has_role('super_admin'::text, NULL::uuid)))
  with check ((has_role('owner'::text, id) OR has_role('admin'::text, id) OR has_role('manager'::text, id) OR has_role('super_admin'::text, NULL::uuid)));

alter policy "Business owners can view booking_services" on public.booking_services
  using ((EXISTS ( SELECT 1
   FROM bookings b
  WHERE ((b.id = booking_services.booking_id) AND ((b.biz_id IN ( SELECT ur.biz_id
           FROM (user_roles ur
             JOIN roles r ON ((ur.role_id = r.id)))
          WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin())))));

alter policy "Business owners can view own bookings" on public.bookings
  using (((biz_id IN ( SELECT ur.biz_id
   FROM (user_roles ur
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin()));

-- 3. service_staff as before.

drop policy service_staff_select on public.service_staff;

drop policy service_staff_insert on public.service_staff;

drop policy service_staff_update on public.service_staff;

drop policy service_staff_delete on public.service_staff;

create policy "Business owners can manage service_staff" on public.service_staff as permissive for all to authenticated
  using (((EXISTS ( SELECT 1
   FROM ((services svc
     JOIN user_roles ur ON ((ur.biz_id = svc.biz_id)))
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((svc.id = service_staff.service_id) AND (ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin()))
  with check (((EXISTS ( SELECT 1
   FROM ((services svc
     JOIN user_roles ur ON ((ur.biz_id = svc.biz_id)))
     JOIN roles r ON ((ur.role_id = r.id)))
  WHERE ((svc.id = service_staff.service_id) AND (ur.user_id = ( SELECT auth.uid() AS uid)) AND (r.key = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))) OR is_super_admin()));

create policy "Super admins can manage all service_staff" on public.service_staff as permissive for all to authenticated
  using (is_super_admin())
  with check (is_super_admin());

create policy "manage service_staff by role" on public.service_staff as permissive for all to authenticated
  using ((has_role('owner'::text, ( SELECT s.biz_id
   FROM staff s
  WHERE (s.id = service_staff.staff_id))) OR has_role('admin'::text, ( SELECT s.biz_id
   FROM staff s
  WHERE (s.id = service_staff.staff_id))) OR has_role('manager'::text, ( SELECT s.biz_id
   FROM staff s
  WHERE (s.id = service_staff.staff_id))) OR has_role('super_admin'::text, NULL::uuid)))
  with check ((has_role('owner'::text, ( SELECT s.biz_id
   FROM staff s
  WHERE (s.id = service_staff.staff_id))) OR has_role('admin'::text, ( SELECT s.biz_id
   FROM staff s
  WHERE (s.id = service_staff.staff_id))) OR has_role('manager'::text, ( SELECT s.biz_id
   FROM staff s
  WHERE (s.id = service_staff.staff_id))) OR has_role('super_admin'::text, NULL::uuid)));

create policy "read service_staff of approved business" on public.service_staff as permissive for select to public
  using (((EXISTS ( SELECT 1
   FROM (services s
     JOIN businesses b ON ((b.id = s.biz_id)))
  WHERE ((s.id = service_staff.service_id) AND (b.is_approved = true)))) OR (EXISTS ( SELECT 1
   FROM (user_roles ur
     JOIN services s ON ((s.id = service_staff.service_id)))
  WHERE ((ur.user_id = ( SELECT auth.uid() AS uid)) AND (ur.biz_id = s.biz_id))))));

create policy "service_staff_read" on public.service_staff as permissive for select to authenticated
  using ((EXISTS ( SELECT 1
   FROM services s
  WHERE ((s.id = service_staff.service_id) AND (has_role('owner'::text, s.biz_id) OR has_role('admin'::text, s.biz_id) OR has_role('manager'::text, s.biz_id))))));

create policy "service_staff_write" on public.service_staff as permissive for all to authenticated
  using ((EXISTS ( SELECT 1
   FROM (services s
     JOIN staff st ON ((st.id = service_staff.staff_id)))
  WHERE ((s.id = service_staff.service_id) AND (s.biz_id = st.biz_id) AND (has_role('owner'::text, s.biz_id) OR has_role('admin'::text, s.biz_id) OR has_role('manager'::text, s.biz_id))))))
  with check ((EXISTS ( SELECT 1
   FROM (services s
     JOIN staff st ON ((st.id = service_staff.staff_id)))
  WHERE ((s.id = service_staff.service_id) AND (s.biz_id = st.biz_id) AND (has_role('owner'::text, s.biz_id) OR has_role('admin'::text, s.biz_id) OR has_role('manager'::text, s.biz_id))))));

create policy "super_all" on public.service_staff as permissive for all to public
  using (is_super_admin())
  with check (is_super_admin());

commit;

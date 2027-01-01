-- Gift certificates on a sum (docs/GIFT_CERTIFICATES.md; the owner's plan of 1 January 2027, point 10).
--
-- The owner sells a certificate for a sum and takes the money himself; the guest pays with it in parts. The sale is an advance, not
-- turnover: turnover and the master's share appear with the visit, as always, from the full price of the line.
--
--   * public.gift_certificates: what was sold. public.gift_certificate_events: who did what and when (append-only).
--   * staff_shift_items.certificate_id / certificate_amount: the part of a line the guest paid with a certificate. THE LINE IS THE USE:
--     there is no second ledger to keep in step. What is left = amount - refund - the lines. A line that leaves the shift (deleted, or the
--     visit corrected to «Не пришёл») gives its part back by itself.
--   * private.apply_certificate_to_line() (before insert, update, delete of a line) is the only place that decides the part: as much of
--     service - prepaid package part + materials as the certificate still has. Tips are never paid with it. It locks the certificate, so
--     two masters cannot spend the same money. The commands that save a shift do not know about certificates: the part follows a new price
--     by itself, and an installed app that has never heard of it loses nothing.
--   * Commands (service role only): sell, extend, reissue (a lost one: the old code stops at once), cancel with a refund of the remainder,
--     put on a line / take off. Reads: the public page by code, a colleague by code, the owner's list, the card, the finance section.
--   * Reports: read_daily_cash_report counts a line's money without the certificate part and adds sales and refunds of certificates;
--     export_shift_lines and correct_booking_status_command carry the part. private.shift_money is not touched.
--   * «Подарочные сертификаты» is a section (docs/BUSINESS_SECTIONS.md) and a tariff feature, on the tariffs that have visit packages.
--     A new business starts without it. «Финансы» cannot be switched off while a valid certificate has money left.
--   * Names typed on a certificate go a year after its end (forget_old_journals, DATA_RETENTION.md).
--
-- ORDER: this migration, then the site. The live site on this database: nothing sells a certificate, every part is 0, all figures stay.
-- Locks: ACCESS EXCLUSIVE on staff_shift_items for two columns without a rewrite (certificate_amount has a constant default), SHARE ROW
--   EXCLUSIVE for its trigger and foreign keys, also on businesses, branches, staff and auth.users (sign-in waits with them, at most the 3 s
--   of lock_timeout for each): a quiet hour. If busy it gives way and rolls back whole: run it again.
-- Rollback: first the site. While no certificate was sold: drop the triggers and columns on staff_shift_items, the two tables and the new
--   functions, restore the changed functions from supabase/generated/function-definitions.sql of the commit before, the
--   features of billing_plans and the two checks (first: delete from public.business_sections where section = 'gift_certificates'). After the first sale keep the tables and columns: they say what is owed to guests.
-- Tests: scripts/test-gift-certificates-db.mjs (isolated), scripts/sql/probe-gift-certificates.sql (whole database, rolled back).
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

-- ---------------------------------------------------------------- 1. what was sold
create table public.gift_certificates (
    id uuid primary key default gen_random_uuid(),
    biz_id uuid not null references public.businesses(id) on delete restrict,
    -- The branch whose cash took the money; the certificate is good in every branch.
    branch_id uuid references public.branches(id) on delete set null,
    -- Whoever holds the code holds the money: 60 random bits, never in a log or an address of ours but /g/<code>.
    code text not null,
    version integer not null default 1,
    amount numeric(12,2) not null,
    payment_method text not null,
    recipient_name text,
    giver_name text,
    valid_until date not null,
    sold_at timestamptz not null default now(),
    sold_by uuid references auth.users(id) on delete set null,
    request_id uuid not null,
    cancelled_at timestamptz,
    cancelled_by uuid references auth.users(id) on delete set null,
    cancel_reason text,
    refund_amount numeric(12,2),
    constraint gift_certificates_code_format check (code ~ '^[0-9A-HJKMNP-TV-Z]{12}$'),
    constraint gift_certificates_amount_range check (amount between 1 and 1000000 and amount = trunc(amount)),
    constraint gift_certificates_payment_method_check check (payment_method in ('cash', 'card', 'transfer')),
    constraint gift_certificates_names_length check (length(recipient_name) <= 80 and length(giver_name) <= 80),
    constraint gift_certificates_cancel_complete check ((cancelled_at is null and cancel_reason is null and refund_amount is null)
        or (cancelled_at is not null and refund_amount between 0 and amount and length(cancel_reason) <= 500))
);
create unique index gift_certificates_code_key on public.gift_certificates (code);
create unique index gift_certificates_request_key on public.gift_certificates (request_id);
create index gift_certificates_biz_sold_idx on public.gift_certificates (biz_id, sold_at desc, id desc);
create index gift_certificates_branch_idx on public.gift_certificates (branch_id) where branch_id is not null;

create table public.gift_certificate_events (
    id bigint generated always as identity primary key,
    certificate_id uuid not null references public.gift_certificates(id) on delete cascade,
    at timestamptz not null default now(),
    kind text not null,
    -- null: the actor's account is gone, or the line was saved by the shift itself.
    actor_id uuid references auth.users(id) on delete set null,
    -- line: whose shift, and how the part of the line changed (+ spent, - given back).
    staff_id uuid references public.staff(id) on delete set null,
    amount numeric(12,2),
    valid_until date,
    constraint gift_certificate_events_kind_check check (kind in ('sold', 'line', 'extended', 'reissued', 'cancelled'))
);
create index gift_certificate_events_certificate_idx on public.gift_certificate_events (certificate_id, at desc);

alter table public.gift_certificates enable row level security;
alter table public.gift_certificate_events enable row level security;
revoke all on public.gift_certificates, public.gift_certificate_events from public, anon, authenticated, service_role;

comment on table public.gift_certificates is 'Gift certificates on a sum. What is left = amount - refund_amount - certificate_amount of the shift lines (private.gift_certificate_left).';
comment on table public.gift_certificate_events is 'Journal of gift certificates: who did what and when. Not a ledger of money: the shift lines are.';

-- ---------------------------------------------------------------- 2. the part of a line
alter table public.staff_shift_items
    add column certificate_id uuid references public.gift_certificates(id) on delete restrict,
    add column certificate_amount numeric(12,2) not null default 0
        constraint staff_shift_items_certificate_amount_range check (certificate_amount >= 0 and (certificate_id is not null or certificate_amount = 0));
create index staff_shift_items_certificate_idx on public.staff_shift_items (certificate_id) where certificate_id is not null;
comment on column public.staff_shift_items.certificate_amount is 'Paid with a gift certificate: a part of service_amount + consumables_amount. Decided by private.apply_certificate_to_line.';

create function private.gift_certificate_left(p_id uuid, p_without_line uuid default null)
returns numeric
language sql
stable
set search_path = pg_catalog, public
as $$
    select c.amount - coalesce(c.refund_amount, 0) - coalesce((select sum(i.certificate_amount) from public.staff_shift_items i
               where i.certificate_id = c.id and i.id is distinct from p_without_line), 0)
      from public.gift_certificates c where c.id = p_id
$$;

create function private.apply_certificate_to_line()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_certificate public.gift_certificates;
    v_shift record;
    v_attach boolean;
    v_refusal text;
    v_left numeric;
    v_due numeric;
begin
    if tg_op = 'DELETE' then
        if old.certificate_id is not null and old.certificate_amount > 0 then
            select * into v_certificate from public.gift_certificates where id = old.certificate_id for update;
            -- Its remainder was paid out; this part would come back to a certificate nobody can use.
            if v_certificate.cancelled_at is not null then raise exception using errcode = 'PT409', message = 'CERTIFICATE_CANCELLED'; end if;
        end if;
        return old;
    end if;
    if tg_op = 'UPDATE' and old.certificate_amount > 0 and new.certificate_id is distinct from old.certificate_id then
        -- The same when it is taken off the line: the guest would owe money that the certificate has already paid.
        select * into v_certificate from public.gift_certificates where id = old.certificate_id for update;
        if v_certificate.cancelled_at is not null then raise exception using errcode = 'PT409', message = 'CERTIFICATE_CANCELLED'; end if;
    end if;
    if new.certificate_id is null then
        new.certificate_amount := 0;
        return new;
    end if;
    v_attach := tg_op = 'INSERT' or new.certificate_id is distinct from old.certificate_id;
    if not v_attach and row(new.service_amount, new.package_amount, new.consumables_amount, new.payment_method)
        is not distinct from row(old.service_amount, old.package_amount, old.consumables_amount, old.payment_method) then
        new.certificate_amount := old.certificate_amount;
        return new;
    end if;
    select * into v_certificate from public.gift_certificates where id = new.certificate_id for update;
    v_left := private.gift_certificate_left(new.certificate_id, new.id);
    if v_attach then
        select sh.biz_id, sh.shift_date into v_shift from public.staff_shifts sh where sh.id = new.shift_id;
        v_refusal := case
            when v_certificate.id is null or v_certificate.biz_id is distinct from v_shift.biz_id then 'CERTIFICATE_NOT_FOUND'
            when v_certificate.cancelled_at is not null then 'CERTIFICATE_CANCELLED'
            when v_certificate.valid_until < v_shift.shift_date then 'CERTIFICATE_EXPIRED'
            when (v_certificate.sold_at at time zone public.finance_business_timezone(v_certificate.biz_id))::date > v_shift.shift_date then 'CERTIFICATE_SOLD_LATER'
            when v_left <= 0 then 'CERTIFICATE_EMPTY' end;
        if v_refusal is not null then
            -- A line that returns to its shift (correct_booking_status_command) comes back without a certificate that cannot pay any more:
            -- the visit must not stay «Не пришёл» because of it.
            if tg_op = 'INSERT' then
                new.certificate_id := null;
                new.certificate_amount := 0;
                return new;
            end if;
            raise exception using errcode = 'PT409', message = v_refusal;
        end if;
    end if;
    -- The same split as in read_daily_cash_report: a «package» line is prepaid whole.
    v_due := new.service_amount + new.consumables_amount
        - case when new.payment_method = 'package' then new.service_amount else least(new.package_amount, new.service_amount) end;
    new.certificate_amount := greatest(least(v_due, v_left), 0);
    return new;
end;
$$;
-- After lock_shift_for_item_write (triggers fire by name): the shift is locked first, then the certificate.
create trigger staff_shift_items_use_certificate before insert or update or delete on public.staff_shift_items
    for each row execute function private.apply_certificate_to_line();

create function private.log_certificate_line()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_staff uuid;
    v_old numeric := case when tg_op <> 'INSERT' then old.certificate_amount else 0 end;
    v_new numeric := case when tg_op <> 'DELETE' then new.certificate_amount else 0 end;
    v_old_id uuid := case when tg_op <> 'INSERT' then old.certificate_id end;
    v_new_id uuid := case when tg_op <> 'DELETE' then new.certificate_id end;
begin
    if v_old_id is not distinct from v_new_id and v_old = v_new then return null; end if;
    select sh.staff_id into v_staff from public.staff_shifts sh where sh.id = case when tg_op = 'DELETE' then old.shift_id else new.shift_id end;
    insert into public.gift_certificate_events (certificate_id, kind, actor_id, staff_id, amount)
    select d.certificate_id, 'line', coalesce(nullif(current_setting('kezek.certificate_actor', true), ''), nullif(current_setting('kezek.booking_actor', true), ''))::uuid, v_staff, sum(d.delta)
      from (values (v_old_id, -v_old), (v_new_id, v_new)) d(certificate_id, delta)
     where d.certificate_id is not null
     group by d.certificate_id having sum(d.delta) <> 0;
    return null;
end;
$$;
create trigger staff_shift_items_log_certificate after insert or update or delete on public.staff_shift_items
    for each row execute function private.log_certificate_line();

-- ---------------------------------------------------------------- 3. the section and the tariff
alter table public.business_sections drop constraint business_sections_section_check;
alter table public.business_sections add constraint business_sections_section_check
    check (section in ('supplies', 'visit_packages', 'gift_certificates', 'promotions', 'assistant', 'reports', 'finance'));
alter table public.billing_plans drop constraint billing_plans_features_check;
alter table public.billing_plans add constraint billing_plans_features_check
    check (features <@ array['finance', 'promotions', 'analytics_full', 'visit_packages', 'gift_certificates', 'branch_analytics', 'priority_support']);
update public.billing_plans set features = array_append(features, 'gift_certificates')
 where 'visit_packages' = any(features) and not ('gift_certificates' = any(features));

create trigger enforce_finance_on_certificate_sales before insert on public.gift_certificates
    for each row execute function private.enforce_finance_on();
create trigger enforce_section_on_certificate_sales before insert on public.gift_certificates
    for each row execute function private.enforce_section_on('gift_certificates');

-- ---------------------------------------------------------------- 4. commands of the owner
create function private.assert_certificate_manager(p_biz_id uuid, p_actor_id uuid)
returns void
language plpgsql
stable
set search_path = pg_catalog, public
as $$
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin')
        or p_biz_id is null or not public.finance_can_manage_business(p_actor_id, p_biz_id) then
        raise exception using errcode = '42501', message = 'FINANCE_FORBIDDEN';
    end if;
end;
$$;

-- 12 letters and digits without I, L, O, U (they are read wrong aloud and from paper): 60 random bits.
create function private.new_gift_certificate_code()
returns text
language sql
volatile
set search_path = pg_catalog, public
as $$
    -- The bytes of a random uuid that hold neither its version nor its variant.
    select string_agg(substr('0123456789ABCDEFGHJKMNPQRSTVWXYZ', (get_byte(r.bytes, n) & 31) + 1, 1), '' order by n)
      from (select uuid_send(gen_random_uuid()) as bytes) r, unnest(array[0, 1, 2, 3, 4, 5, 10, 11, 12, 13, 14, 15]) n
$$;

-- What a person typed or read from paper.
create function private.gift_certificate_code(p_code text)
returns text
language sql
immutable
set search_path = pg_catalog, public
as $$
    select translate(regexp_replace(upper(left(coalesce(p_code, ''), 60)), '[^0-9A-Z]', '', 'g'), 'OIL', '011')
$$;

create function private.gift_certificate_json(p_id uuid)
returns jsonb
language sql
stable
set search_path = pg_catalog, public
as $$
    select jsonb_build_object('id', c.id, 'code', c.code, 'version', c.version, 'amount', c.amount, 'left', case when c.cancelled_at is null then l.left_amount else 0 end,
        'used', c.amount - coalesce(c.refund_amount, 0) - l.left_amount, 'paymentMethod', c.payment_method, 'recipientName', c.recipient_name, 'giverName', c.giver_name,
        'validUntil', c.valid_until, 'soldAt', c.sold_at, 'branchId', c.branch_id, 'cancelledAt', c.cancelled_at, 'refundAmount', c.refund_amount, 'cancelReason', c.cancel_reason,
        'state', case when c.cancelled_at is not null then 'cancelled' when l.left_amount <= 0 then 'used'
            when c.valid_until < (statement_timestamp() at time zone public.finance_business_timezone(c.biz_id))::date then 'expired' else 'active' end)
      from public.gift_certificates c, lateral (select private.gift_certificate_left(c.id) as left_amount) l
     where c.id = p_id
$$;

create function public.sell_gift_certificate(p_biz_id uuid, p_actor_id uuid, p_amount numeric, p_payment_method text, p_branch_id uuid,
    p_recipient_name text, p_giver_name text, p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_row public.gift_certificates;
    v_branch uuid := p_branch_id;
    v_branches integer;
    v_recipient text := nullif(btrim(p_recipient_name), '');
    v_giver text := nullif(btrim(p_giver_name), '');
begin
    perform private.assert_certificate_manager(p_biz_id, p_actor_id);
    if p_request_id is null or p_amount is null or p_amount::text in ('NaN', 'Infinity', '-Infinity') or p_amount <> trunc(p_amount) or p_amount not between 1 and 1000000
        or p_payment_method is null or p_payment_method not in ('cash', 'card', 'transfer') or length(v_recipient) > 80 or length(v_giver) > 80 then
        raise exception using errcode = '22023', message = 'CERTIFICATE_SALE_INVALID';
    end if;
    -- The same press again (double click, an answer that was lost) returns what it sold.
    perform pg_advisory_xact_lock(hashtextextended('gift_certificate:' || p_request_id::text, 0));
    select * into v_row from public.gift_certificates where request_id = p_request_id;
    if found then
        if row(v_row.biz_id, v_row.amount, v_row.payment_method, v_row.recipient_name, v_row.giver_name)
            is distinct from row(p_biz_id, p_amount::numeric(12,2), p_payment_method, v_recipient, v_giver)
            or (p_branch_id is not null and v_row.branch_id is distinct from p_branch_id) then
            raise exception using errcode = 'PT409', message = 'CERTIFICATE_REQUEST_REUSED';
        end if;
        return jsonb_build_object('replayed', true, 'certificate', private.gift_certificate_json(v_row.id));
    end if;
    -- Whose cash took the money: as in sell_visit_package.
    if v_branch is null then
        select count(*), (array_agg(id))[1] into v_branches, v_branch from public.branches where biz_id = p_biz_id and is_active is true;
        if v_branches > 1 then raise exception using errcode = '22023', message = 'CERTIFICATE_BRANCH_REQUIRED'; end if;
    elsif not exists (select 1 from public.branches where id = v_branch and biz_id = p_biz_id and is_active is true) then
        raise exception using errcode = '22023', message = 'CERTIFICATE_BRANCH_INVALID';
    end if;
    insert into public.gift_certificates (biz_id, branch_id, code, amount, payment_method, recipient_name, giver_name, valid_until, sold_at, sold_by, request_id)
    values (p_biz_id, v_branch, private.new_gift_certificate_code(), p_amount, p_payment_method, v_recipient, v_giver,
        ((statement_timestamp() at time zone public.finance_business_timezone(p_biz_id))::date + interval '1 year')::date, statement_timestamp(), p_actor_id, p_request_id)
    returning * into v_row;
    insert into public.gift_certificate_events (certificate_id, kind, actor_id, amount, valid_until) values (v_row.id, 'sold', p_actor_id, v_row.amount, v_row.valid_until);
    return jsonb_build_object('replayed', false, 'certificate', private.gift_certificate_json(v_row.id));
end;
$$;

-- p_version: what the owner saw. Every change raises it, so a repeated press or an old screen changes nothing twice.
create function private.lock_gift_certificate(p_biz_id uuid, p_actor_id uuid, p_certificate_id uuid, p_version integer)
returns public.gift_certificates
language plpgsql
set search_path = pg_catalog, public
as $$
declare v_row public.gift_certificates;
begin
    perform private.assert_certificate_manager(p_biz_id, p_actor_id);
    select * into v_row from public.gift_certificates where id = p_certificate_id and biz_id = p_biz_id for update;
    if not found then raise exception using errcode = 'P0002', message = 'CERTIFICATE_NOT_FOUND'; end if;
    if v_row.cancelled_at is not null then raise exception using errcode = 'PT409', message = 'CERTIFICATE_CANCELLED'; end if;
    if p_version is distinct from v_row.version then raise exception using errcode = 'PT409', message = 'CERTIFICATE_STALE'; end if;
    return v_row;
end;
$$;

create function public.extend_gift_certificate(p_biz_id uuid, p_actor_id uuid, p_certificate_id uuid, p_version integer, p_valid_until date)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_row public.gift_certificates := private.lock_gift_certificate(p_biz_id, p_actor_id, p_certificate_id, p_version);
    v_today date := (statement_timestamp() at time zone public.finance_business_timezone(p_biz_id))::date;
begin
    -- Only longer: the guest was promised the date on the picture.
    if p_valid_until is null or p_valid_until <= v_row.valid_until or p_valid_until < v_today or p_valid_until > v_today + 1830 then
        raise exception using errcode = '22023', message = 'CERTIFICATE_DATE_INVALID';
    end if;
    update public.gift_certificates set valid_until = p_valid_until, version = version + 1 where id = v_row.id;
    insert into public.gift_certificate_events (certificate_id, kind, actor_id, valid_until) values (v_row.id, 'extended', p_actor_id, p_valid_until);
    return private.gift_certificate_json(v_row.id);
end;
$$;

create function public.reissue_gift_certificate(p_biz_id uuid, p_actor_id uuid, p_certificate_id uuid, p_version integer)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare v_row public.gift_certificates := private.lock_gift_certificate(p_biz_id, p_actor_id, p_certificate_id, p_version);
begin
    update public.gift_certificates set code = private.new_gift_certificate_code(), version = version + 1 where id = v_row.id;
    insert into public.gift_certificate_events (certificate_id, kind, actor_id) values (v_row.id, 'reissued', p_actor_id);
    return private.gift_certificate_json(v_row.id);
end;
$$;

create function public.cancel_gift_certificate(p_biz_id uuid, p_actor_id uuid, p_certificate_id uuid, p_version integer, p_reason text, p_expected_refund numeric)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_row public.gift_certificates := private.lock_gift_certificate(p_biz_id, p_actor_id, p_certificate_id, p_version);
    v_reason text := btrim(coalesce(p_reason, ''));
    v_refund numeric;
begin
    if length(v_reason) not between 3 and 500 then raise exception using errcode = '22023', message = 'CERTIFICATE_REASON_REQUIRED'; end if;
    -- The price of a line in an open shift may still change, and with it the remainder.
    if exists (select 1 from public.staff_shift_items i join public.staff_shifts sh on sh.id = i.shift_id where i.certificate_id = v_row.id and sh.status = 'open') then
        raise exception using errcode = 'PT409', message = 'CERTIFICATE_IN_OPEN_SHIFT';
    end if;
    v_refund := private.gift_certificate_left(v_row.id);
    if p_expected_refund is distinct from v_refund then raise exception using errcode = 'PT409', message = 'CERTIFICATE_STALE'; end if;
    update public.gift_certificates set cancelled_at = statement_timestamp(), cancelled_by = p_actor_id, cancel_reason = v_reason, refund_amount = v_refund, version = version + 1
     where id = v_row.id;
    insert into public.gift_certificate_events (certificate_id, kind, actor_id, amount) values (v_row.id, 'cancelled', p_actor_id, v_refund);
    return private.gift_certificate_json(v_row.id);
end;
$$;

-- ---------------------------------------------------------------- 5. at the visit
-- Puts a certificate on a saved line of an open shift, or takes it off (p_code null). The master himself or the owner.
create function public.set_shift_line_certificate(p_biz_id uuid, p_staff_id uuid, p_actor_id uuid, p_item_id uuid, p_code text, p_expected_revision bigint)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_shift public.staff_shifts;
    v_certificate uuid;
    v_line public.staff_shift_items;
begin
    if auth.role() is distinct from 'service_role' or p_actor_id is null then raise exception using errcode = '42501', message = 'FINANCE_FORBIDDEN'; end if;
    perform public.assert_finance_access(p_biz_id, p_staff_id, p_actor_id);
    -- The lock order of save and close: the master, the shift, then the line and the certificate.
    perform 1 from public.staff where id = p_staff_id and biz_id = p_biz_id for update;
    select sh.* into v_shift from public.staff_shifts sh join public.staff_shift_items i on i.shift_id = sh.id
     where i.id = p_item_id and sh.staff_id = p_staff_id and sh.biz_id = p_biz_id for update of sh;
    if not found then raise exception using errcode = 'PT409', message = 'SHIFT_STALE'; end if;
    if v_shift.status <> 'open' then raise exception using errcode = 'PT409', message = 'SHIFT_CLOSED'; end if;
    if p_expected_revision is distinct from v_shift.ledger_revision then raise exception using errcode = 'PT409', message = 'SHIFT_STALE'; end if;
    if p_code is not null then
        select c.id into v_certificate from public.gift_certificates c where c.code = private.gift_certificate_code(p_code) and c.biz_id = p_biz_id;
        if not found then raise exception using errcode = 'P0002', message = 'CERTIFICATE_NOT_FOUND'; end if;
    end if;
    perform set_config('kezek.certificate_actor', p_actor_id::text, true);
    update public.staff_shift_items set certificate_id = v_certificate where id = p_item_id returning * into v_line;
    perform set_config('kezek.certificate_actor', '', true);
    return jsonb_build_object('itemId', v_line.id, 'certificateId', v_line.certificate_id, 'certificateAmount', v_line.certificate_amount,
        'left', case when v_line.certificate_id is not null then private.gift_certificate_left(v_line.certificate_id) end,
        'revision', (select sh.ledger_revision from public.staff_shifts sh where sh.id = v_shift.id));
end;
$$;

-- The page of the gift: whoever has the code sees it. Nothing about the business that its public page does not show.
create function public.read_gift_certificate_page(p_code text, p_actor_id uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select (private.gift_certificate_json(c.id) - array['id', 'version', 'paymentMethod', 'soldAt', 'branchId', 'cancelReason', 'refundAmount', 'cancelledAt'])
        || jsonb_build_object('bizId', b.id, 'bizName', b.name, 'bizSlug', b.slug,
            -- A colleague who opened it with the phone's camera is offered to take the price off.
            'staffId', (select s.id from public.staff s where s.biz_id = b.id and s.user_id = p_actor_id and s.is_active order by s.id limit 1),
            'manager', public.finance_can_manage_business(p_actor_id, b.id))
      from public.gift_certificates c join public.businesses b on b.id = c.biz_id
     where c.code = private.gift_certificate_code(p_code)
$$;

-- ---------------------------------------------------------------- 6. what the owner sees
create function public.list_gift_certificates(p_biz_id uuid, p_actor_id uuid, p_finished boolean default false, p_search text default null,
    p_before timestamptz default null, p_before_id uuid default null, p_limit integer default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_search text := nullif(btrim(p_search), '');
    v_code text := private.gift_certificate_code(p_search);
    v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
begin
    perform private.assert_certificate_manager(p_biz_id, p_actor_id);
    return (with all_rows as materialized (
        select c.id, c.sold_at, private.gift_certificate_json(c.id) as j, c.recipient_name, c.giver_name, c.code from public.gift_certificates c where c.biz_id = p_biz_id
    ), page as (
        select r.* from all_rows r
         where (r.j ->> 'state' <> 'active') = coalesce(p_finished, false)
           and (v_search is null or position(lower(v_search) in lower(concat_ws(' ', r.recipient_name, r.giver_name))) > 0
                or (length(v_code) >= 4 and position(v_code in r.code) > 0))
           and (p_before is null or (r.sold_at, r.id) < (p_before, p_before_id))
         order by r.sold_at desc, r.id desc limit v_limit + 1
    )
    select jsonb_build_object(
        'items', coalesce((select jsonb_agg(p.j order by p.sold_at desc, p.id desc) from (select * from page order by sold_at desc, id desc limit v_limit) p), '[]'::jsonb),
        'hasMore', (select count(*) > v_limit from page),
        -- What the business owes to guests now.
        'owed', coalesce((select sum((r.j ->> 'left')::numeric) from all_rows r where r.j ->> 'state' = 'active'), 0),
        'active', (select count(*) from all_rows r where r.j ->> 'state' = 'active'),
        'finished', (select count(*) from all_rows r where r.j ->> 'state' <> 'active')));
end;
$$;

create function public.read_gift_certificate(p_biz_id uuid, p_actor_id uuid, p_certificate_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare v_result jsonb;
begin
    perform private.assert_certificate_manager(p_biz_id, p_actor_id);
    select private.gift_certificate_json(c.id) || jsonb_build_object(
        'soldByName', (select pr.full_name from public.profiles pr where pr.id = c.sold_by),
        'inOpenShift', exists (select 1 from public.staff_shift_items i join public.staff_shifts sh on sh.id = i.shift_id where i.certificate_id = c.id and sh.status = 'open'),
        'uses', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'date', sh.shift_date, 'amount', i.certificate_amount, 'serviceName', i.service_name,
                'price', i.service_amount, 'staffName', st.full_name) order by sh.shift_date desc, i.created_at desc, i.id)
            from public.staff_shift_items i join public.staff_shifts sh on sh.id = i.shift_id join public.staff st on st.id = sh.staff_id
           where i.certificate_id = c.id and i.certificate_amount > 0), '[]'::jsonb),
        'events', coalesce((select jsonb_agg(jsonb_build_object('at', e.at, 'kind', e.kind, 'amount', e.amount, 'validUntil', e.valid_until,
                'actorName', pr.full_name, 'staffName', st.full_name) order by e.at desc, e.id desc)
            from (select * from public.gift_certificate_events where certificate_id = c.id order by at desc, id desc limit 100) e
            left join public.profiles pr on pr.id = e.actor_id left join public.staff st on st.id = e.staff_id), '[]'::jsonb))
      into v_result from public.gift_certificates c where c.id = p_certificate_id and c.biz_id = p_biz_id;
    if v_result is null then raise exception using errcode = 'P0002', message = 'CERTIFICATE_NOT_FOUND'; end if;
    return v_result;
end;
$$;

-- «Финансы»: sales, refunds and uses of a period, and the advance at its end. The use counts on the day of its shift.
create function public.read_gift_certificate_finance(p_biz_id uuid, p_actor_id uuid, p_date_from date, p_date_to date, p_branch_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare v_tz text; v_as_of date;
begin
    perform private.assert_certificate_manager(p_biz_id, p_actor_id);
    if p_date_from is null or p_date_to is null or p_date_to - p_date_from not between 0 and 365 then
        raise exception using errcode = '22023', message = 'REPORT_SCOPE_OR_RANGE_INVALID';
    end if;
    if p_branch_id is not null and not exists (select 1 from public.branches where id = p_branch_id and biz_id = p_biz_id) then
        raise exception using errcode = '42501', message = 'REPORT_SCOPE_INVALID';
    end if;
    v_tz := public.finance_business_timezone(p_biz_id);
    v_as_of := least(p_date_to, (statement_timestamp() at time zone v_tz)::date);
    return (with c as materialized (
        select g.*, (g.sold_at at time zone v_tz)::date as sold_day, (g.cancelled_at at time zone v_tz)::date as cancelled_day
          from public.gift_certificates g where g.biz_id = p_biz_id and (p_branch_id is null or g.branch_id = p_branch_id)
    ), uses as materialized (
        select i.certificate_id, i.certificate_amount as amount, sh.shift_date from public.staff_shift_items i join public.staff_shifts sh on sh.id = i.shift_id
         where i.certificate_amount > 0 and i.certificate_id in (select c.id from c)
    ), balance as (
        select c.id, c.valid_until, c.amount - coalesce((select sum(u.amount) from uses u where u.certificate_id = c.id and u.shift_date <= v_as_of), 0) as left_amount
          from c where c.sold_day <= v_as_of and (c.cancelled_day is null or c.cancelled_day > v_as_of)
    ), used as (
        -- Where the guest came, as in read_daily_cash_report: a certificate is good in every branch.
        select i.certificate_amount as amount from public.staff_shift_items i join public.staff_shifts sh on sh.id = i.shift_id left join public.staff st on st.id = sh.staff_id
         where sh.biz_id = p_biz_id and sh.shift_date between p_date_from and p_date_to and i.certificate_amount > 0
           and (p_branch_id is null or coalesce(sh.branch_id, st.branch_id) = p_branch_id)
    )
    select jsonb_build_object('dateFrom', p_date_from, 'dateTo', p_date_to, 'branchId', p_branch_id, 'asOf', v_as_of,
        'sales', (select jsonb_build_object('count', count(*), 'total', coalesce(sum(amount), 0), 'cash', coalesce(sum(amount) filter (where payment_method = 'cash'), 0),
                'card', coalesce(sum(amount) filter (where payment_method = 'card'), 0), 'transfer', coalesce(sum(amount) filter (where payment_method = 'transfer'), 0))
            from c where sold_day between p_date_from and p_date_to),
        'refunds', (select jsonb_build_object('count', count(*), 'total', coalesce(sum(refund_amount), 0), 'cash', coalesce(sum(refund_amount) filter (where payment_method = 'cash'), 0),
                'card', coalesce(sum(refund_amount) filter (where payment_method = 'card'), 0), 'transfer', coalesce(sum(refund_amount) filter (where payment_method = 'transfer'), 0))
            from c where cancelled_day between p_date_from and p_date_to),
        'used', (select jsonb_build_object('count', count(*), 'total', coalesce(sum(amount), 0)) from used),
        'advanceRemaining', coalesce((select sum(left_amount) from balance where valid_until >= v_as_of), 0),
        'advanceCertificates', (select count(*) from balance where valid_until >= v_as_of and left_amount > 0),
        'expiredUnused', coalesce((select sum(left_amount) from balance where valid_until < v_as_of), 0)));
end;
$$;

-- ---------------------------------------------------------------- 7. functions that learn about certificates
-- Bodies of the chain with the marked lines changed; grants stay as they are.
CREATE OR REPLACE FUNCTION public.save_staff_shift_command(p_staff_id uuid, p_biz_id uuid, p_shift_date date, p_items jsonb, p_actor_id uuid DEFAULT NULL::uuid, p_allow_create boolean DEFAULT false, p_expected_revision bigint DEFAULT NULL::bigint, p_expected_shift_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_shift public.staff_shifts%rowtype; v_result jsonb; v_items jsonb; v_today date; v_date date;
begin
    perform public.assert_finance_access(p_biz_id,p_staff_id,p_actor_id);
    -- Use the same ordering as Save and Close. The staff lock also serializes
    -- competing creation attempts when there is no shift row to lock yet.
    perform 1 from public.staff where id=p_staff_id and biz_id=p_biz_id for update;
    if not found then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    v_today:=(statement_timestamp() at time zone public.finance_business_timezone(p_biz_id))::date;
    if p_expected_shift_id is not null then
        select shift_date into v_date from public.staff_shifts where id=p_expected_shift_id and staff_id=p_staff_id and biz_id=p_biz_id;
        if not found or (p_shift_date is not null and p_shift_date<>v_date) then
            raise exception using errcode='PT409',message='SHIFT_DATE_MISMATCH';
        end if;
        p_shift_date:=v_date;
    else
        p_shift_date:=coalesce(p_shift_date,v_today);
    end if;
    select * into v_shift from public.staff_shifts
        where staff_id=p_staff_id and shift_date=p_shift_date for update;
    if found then
        if v_shift.biz_id is distinct from p_biz_id then
            raise exception using errcode='42501',message='FINANCE_FORBIDDEN';
        end if;
        if v_shift.status<>'open' then raise exception using errcode='PT409',message='SHIFT_CLOSED'; end if;
        if p_expected_shift_id is distinct from v_shift.id or
            p_expected_revision is distinct from v_shift.ledger_revision then
            raise exception using errcode='PT409',message='SHIFT_STALE';
        end if;
    elsif p_expected_shift_id is not null or p_expected_revision is not null then
        raise exception using errcode='PT409',message='SHIFT_STALE';
    end if;
    if p_shift_date>v_today or (v_shift.id is null and p_shift_date<>v_today) then
        raise exception using errcode='PT409',message='SHIFT_DATE_REQUIRES_EXISTING_SHIFT';
    end if;
    v_result:=public.save_staff_shift_command_internal_v1(
        p_staff_id,p_biz_id,p_shift_date,p_items,p_actor_id,p_allow_create,p_expected_revision);
    -- The inner command still owns its locks. Return persisted IDs and effective
    -- promotion/package amounts from this transaction, never a later HTTP read.
    select coalesce(jsonb_agg(jsonb_build_object(
        'id',id,'clientName',coalesce(client_name,''),'serviceName',coalesce(service_name,''),
        'serviceAmount',service_amount,'consumablesAmount',consumables_amount,
        'tipAmount',tip_amount,'paymentMethod',payment_method,'discountAmount',discount_amount,'packageAmount',package_amount,
        'certificateAmount',certificate_amount,
        'bookingId',booking_id,'note',note,'createdAt',created_at
    ) order by created_at desc,id),'[]'::jsonb) into v_items
    from public.staff_shift_items where shift_id=(v_result->>'shift_id')::uuid;
    return v_result||jsonb_build_object('items',v_items);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.correct_booking_status_command(p_booking_id uuid, p_biz_id uuid, p_actor_id uuid, p_attended boolean, p_reason text, p_apply boolean DEFAULT false, p_amount numeric DEFAULT NULL::numeric, p_payment_method text DEFAULT NULL::text, p_expected_revision bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET lock_timeout TO '5s'
AS $function$
declare
    v_role text := coalesce(nullif(current_setting('role', true), 'none'), session_user);
    -- Why the package visit or the promotion came back, in the owner's language (the site gives the words).
    v_reason text := btrim(coalesce(p_reason, ''));
    v_target public.booking_status;
    v_seen public.bookings%rowtype; v_booking public.bookings%rowtype; v_after public.bookings%rowtype;
    v_shift public.staff_shifts%rowtype; v_counted public.staff_shifts%rowtype; v_line public.staff_shift_items%rowtype;
    v_until timestamptz; v_finance boolean;
    v_sign integer := 0; -- the line leaves the shift (-1), enters it (1), or no money moves (0)
    v_kept jsonb; -- {line, benefit}: the line a correction took out of the shift
    v_restored boolean := false; -- it returns as it was
    v_base numeric; v_method text; v_name text; v_benefit jsonb; v_given jsonb; v_pm numeric; v_ps numeric; v_money record; v_use uuid;
begin
    if v_role not in ('service_role', 'postgres', 'supabase_admin') or p_actor_id is null
        or not public.finance_can_manage_business(p_actor_id, p_biz_id) then
        raise exception using errcode = '42501', message = 'BOOKING_FORBIDDEN';
    end if;
    if p_attended is null then raise exception using errcode = '22023', message = 'ATTENDANCE_REQUIRED'; end if;
    if length(v_reason) not between 3 and 500 then raise exception using errcode = '22023', message = 'CORRECTION_REASON_REQUIRED'; end if;
    v_target := case when p_attended then 'paid' else 'no_show' end;

    -- The lock order of save and close: the master, the shift, the booking.
    select * into v_seen from public.bookings where id = p_booking_id;
    if not found then raise exception using errcode = 'P0002', message = 'BOOKING_NOT_FOUND'; end if;
    if v_seen.biz_id is distinct from p_biz_id then raise exception using errcode = '42501', message = 'BOOKING_FORBIDDEN'; end if;
    perform 1 from public.staff where id = v_seen.staff_id for update;
    -- «Финансы» are not switched while the money is counted (docs/BUSINESS_SECTIONS.md).
    perform pg_advisory_xact_lock_shared(hashtextextended('section:' || p_biz_id::text || ':finance', 0));
    v_finance := private.business_section_on(p_biz_id, 'finance');
    select * into v_line from public.staff_shift_items where booking_id = p_booking_id;
    -- One shift a day for a master; a booking's line is always in the shift of its master and day (SHIFT_BOOKING_SCOPE).
    select * into v_shift from public.staff_shifts
     where biz_id = p_biz_id and staff_id = v_seen.staff_id
       and (id = v_line.shift_id or (v_line.id is null
            and shift_date = (v_seen.start_at at time zone public.finance_business_timezone(p_biz_id))::date))
     for update;
    v_booking := public._assert_booking_transition_access(p_booking_id);
    if row(v_booking.biz_id, v_booking.staff_id, v_booking.start_at) is distinct from row(v_seen.biz_id, v_seen.staff_id, v_seen.start_at)
        or (v_line.id is not null and v_shift.id is null) then
        raise exception using errcode = 'PT409', message = 'BOOKING_CHANGED';
    end if;

    v_until := private.booking_correction_until(p_booking_id);
    if v_booking.status = v_target then
        return jsonb_build_object('ok', true, 'status', v_booking.status, 'applied', false, 'already', true, 'until', v_until);
    end if;
    if v_booking.status not in ('paid', 'no_show') then raise exception using errcode = 'PT409', message = 'CORRECTION_NOT_FINISHED'; end if;
    if v_until is null or v_until <= statement_timestamp() then raise exception using errcode = 'PT409', message = 'CORRECTION_TOO_LATE'; end if;
    -- A review says the client was there; without this a bad one could be taken off the rating.
    if not p_attended and exists (select 1 from public.reviews r where r.booking_id = p_booking_id) then
        raise exception using errcode = 'PT409', message = 'CORRECTION_HAS_REVIEW';
    end if;

    if p_attended and v_line.id is null and v_shift.id is not null and v_finance then
        if p_amount::text in ('NaN', 'Infinity', '-Infinity') or p_amount < 0 or p_amount > 100000000 or p_payment_method not in ('cash', 'card', 'transfer') then
            raise exception using errcode = '22023', message = 'CORRECTION_AMOUNT_INVALID';
        end if;
        select e.shift_line into v_kept from public.booking_events e
         where e.booking_id = p_booking_id and e.old_status is distinct from e.new_status order by e.created_at desc, e.id limit 1;
        -- The price before the benefit, as in a line of the shift: given now, or the one the line had, or the price list.
        v_base := round(coalesce(p_amount, (v_kept #>> '{benefit,base}')::numeric, (v_kept #>> '{line,service_amount}')::numeric,
            private.booking_catalog_amount(p_booking_id)), 2);
        v_method := coalesce(p_payment_method, nullif(v_kept #>> '{line,payment_method}', 'package'), 'cash');
    end if;

    begin
        -- The history names who corrected it; the flag opens a closed shift to this booking's line and nothing else.
        perform set_config('kezek.booking_actor', p_actor_id::text, true);
        perform set_config('kezek.status_correction', p_booking_id::text, true);
        if p_attended then
            -- 20261231680000: «Не пришёл» gave the time to somebody from the live queue, and this visit took place all the same. Both did: the one of
            -- the queue goes on over the time of the other. An ordinary booking in this time is still in the way (no_overlap).
            update public.bookings q set off_calendar = true
             where q.staff_id = v_booking.staff_id and q.id <> p_booking_id and q.source = 'walk_in' and not q.off_calendar
               and q.status in ('confirmed', 'paid') and q.time_range && v_booking.time_range;
            if v_booking.source = 'walk_in' and exists (select 1 from public.bookings o
                where o.staff_id = v_booking.staff_id and o.id <> p_booking_id and not o.off_calendar
                  and o.status in ('hold', 'confirmed', 'paid') and o.time_range && v_booking.time_range) then
                update public.bookings set off_calendar = true where id = p_booking_id;
            end if;
        end if;
        if not p_attended then
            v_given := coalesce(v_booking.subscription_applied, v_booking.promotion_applied);
            if v_line.id is not null then
                v_sign := -1;
                v_kept := jsonb_build_object('line', to_jsonb(v_line) - 'client_name' - 'note', 'benefit', private.booking_line_benefit(p_booking_id));
                -- The line first: a visit of a closed shift is otherwise not given back (PACKAGE_USE_SHIFT_CLOSED).
                delete from public.staff_shift_items where id = v_line.id;
            end if;
            for v_use in select u.id from public.client_visit_package_uses u where u.booking_id = p_booking_id and u.reverted_at is null loop
                perform public.revert_visit_package_use(p_biz_id, p_actor_id, v_use, v_reason);
                update public.client_visit_package_uses set status_correction = true where id = v_use;
            end loop;
            if v_booking.promotion_applied is not null then
                perform public.revert_promotion_use(p_biz_id, p_actor_id, p_booking_id, v_reason);
            end if;
            perform public.update_booking_status_no_check(p_booking_id, v_target);
            update public.booking_events set shift_line = v_kept
             where v_sign <> 0 and id = (select e.id from public.booking_events e where e.booking_id = p_booking_id order by e.created_at desc, e.id limit 1);
        elsif v_line.id is not null then
            -- The shift already has the money of this visit, entered by hand: only the status was wrong.
            perform public.update_booking_status_no_check(p_booking_id, v_target);
        else
            if v_kept is not null or v_shift.status = 'closed' then
                perform set_config('kezek.promotion_base', jsonb_build_object(p_booking_id::text, v_base)::text, true);
            end if;
            if v_base = 0 and (p_amount is not null or v_kept is not null)
                and not exists (select 1 from public.client_visit_packages c where c.id = private.visit_package_pick(p_booking_id) and c.kind = 'prepaid') then
                -- A free visit has nothing to discount; without this the price list would be counted (private.promotion_base_amount).
                perform public.update_booking_status_no_check(p_booking_id, v_target);
            else
                perform public.update_booking_status_with_promotion(p_booking_id, v_target);
            end if;
            v_benefit := private.booking_line_benefit(p_booking_id);
            v_restored := v_kept is not null and p_amount is null and v_benefit is not distinct from nullif(v_kept -> 'benefit', 'null'::jsonb);
            v_sign := case when v_restored or (v_finance and v_shift.status = 'closed') then 1 else 0 end;
        end if;
        if p_apply then
            -- The owner saw another shift, or was asked for a sum that has no place any more: the window counts again.
            if (v_sign <> 0 and p_expected_revision is distinct from v_shift.ledger_revision) or (p_attended and p_amount is not null and v_sign <> 1) then
                raise exception using errcode = 'PT409', message = 'SHIFT_STALE';
            end if;
            if v_sign = 1 and p_amount is null and not v_restored then raise exception using errcode = '22023', message = 'CORRECTION_AMOUNT_REQUIRED'; end if;
        end if;
        select * into v_after from public.bookings where id = p_booking_id;
        if v_after.status is distinct from v_target then raise exception using errcode = 'P0001', message = 'CORRECTION_UNCONFIRMED'; end if;
        if p_attended then v_given := coalesce(v_after.subscription_applied, v_after.promotion_applied); end if;

        if v_sign = 1 then
            v_name := left(coalesce(nullif(btrim(v_after.client_name), ''), (select nullif(btrim(pr.full_name), '') from public.profiles pr where pr.id = v_after.client_id)), 200);
        end if;
        if v_restored then
            insert into public.staff_shift_items select r.* from jsonb_populate_record(null::public.staff_shift_items,
                (v_kept -> 'line') || jsonb_build_object('id', gen_random_uuid(), 'shift_id', v_shift.id, 'client_name', v_name)) r
            returning * into v_line;
        elsif v_sign = 1 then
            -- The tips and the materials of a line that left the shift return with it whatever the price is now.
            insert into public.staff_shift_items (shift_id, booking_id, client_name, service_name, service_amount, consumables_amount, tip_amount,
                payment_method, benefit_price, discount_amount, package_amount, benefit_base, certificate_id)
            values (v_shift.id, p_booking_id, v_name,
                left(coalesce(
                    (select string_agg(s.name_ru, ', ' order by bs.order_index nulls last, bs.id) from public.booking_services bs
                        join public.services s on s.id = bs.service_id where bs.booking_id = p_booking_id),
                    (select s.name_ru from public.services s where s.id = v_after.service_id)), 200),
                coalesce((v_benefit ->> 'final')::numeric, v_base),
                coalesce((v_kept #>> '{line,consumables_amount}')::numeric, 0), coalesce((v_kept #>> '{line,tip_amount}')::numeric, 0),
                case when coalesce((v_benefit ->> 'package_only')::boolean, false) then 'package' else v_method end,
                (v_benefit ->> 'final')::numeric, coalesce((v_benefit ->> 'discount')::numeric, 0),
                coalesce((v_benefit ->> 'package_amount')::numeric, 0), (v_benefit ->> 'base')::numeric,
                -- 20261231930000: it pays again as far as it still can (private.apply_certificate_to_line).
                (v_kept #>> '{line,certificate_id}')::uuid)
            returning * into v_line;
        end if;

        if v_sign <> 0 then
            -- The shift changes by exactly this line. A closed one keeps the terms, hours and rate it was closed with; an open one
            -- has no hours yet (as in recompute_open_shift_totals).
            v_pm := v_shift.percent_master; v_ps := v_shift.percent_salon;
            if v_shift.status = 'open' and not private.shift_uses_own_terms(v_shift) then
                select s.percent_master, s.percent_salon into v_pm, v_ps from public.staff s where s.id = v_shift.staff_id;
            end if;
            select * into v_money from private.shift_money(
                greatest(coalesce(v_shift.total_amount, 0) + v_sign * v_line.service_amount, 0),
                greatest(coalesce(v_shift.consumables_amount, 0) + v_sign * v_line.consumables_amount, 0),
                greatest(coalesce(v_shift.discount_amount, 0) + v_sign * v_line.discount_amount, 0),
                v_pm, v_ps, case when v_shift.status = 'closed' then v_shift.hours_worked end, case when v_shift.status = 'closed' then v_shift.hourly_rate end);
            update public.staff_shifts set total_amount = v_money.total_amount, consumables_amount = v_money.consumables_amount,
                discount_amount = greatest(coalesce(discount_amount, 0) + v_sign * v_line.discount_amount, 0),
                tips_amount = greatest(coalesce(tips_amount, 0) + v_sign * v_line.tip_amount, 0),
                master_share = v_money.master_share, salon_share = v_money.salon_share,
                guaranteed_amount = case when status = 'closed' then v_money.guaranteed_amount else guaranteed_amount end,
                topup_amount = case when status = 'closed' then v_money.topup_amount else topup_amount end
             where id = v_shift.id returning * into v_counted;
            if v_shift.status = 'closed' then
                perform public.update_shift_aggregates(v_shift.staff_id, v_shift.biz_id, v_shift.shift_date, 0, 0, 0, 0, 0, 0);
            end if;
        end if;
        -- A visit of the live queue ends there the same way.
        update public.walk_in_queue_entries set status = case when p_attended then 'done' else 'skipped' end,
                close_reason = case when p_attended then null else 'no_show' end
         where booking_id = p_booking_id and status in ('done', 'skipped');

        if not coalesce(p_apply, false) then raise exception using errcode = 'P0001', message = 'CORRECTION_PREVIEW_ROLLBACK'; end if;
        perform set_config('kezek.promotion_base', '', true);
        perform set_config('kezek.status_correction', '', true);
        perform set_config('kezek.booking_actor', '', true);
    exception
        -- «Не пришёл» gave the time to somebody else.
        when exclusion_violation then raise exception using errcode = 'PT409', message = 'CORRECTION_TIME_TAKEN';
        when others then
            if sqlerrm <> 'CORRECTION_PREVIEW_ROLLBACK' then raise; end if;
    end;

    return jsonb_build_object('ok', true, 'status', v_target, 'applied', coalesce(p_apply, false), 'already', false, 'until', v_until,
        -- What becomes of the money: the shift is counted again; the shift already has the visit, entered by hand; its open shift takes the
        -- line as always; or no money at all.
        'money', case when v_sign <> 0 then 'moved' when p_attended and v_line.id is not null then 'entered'
            when p_attended and v_finance and v_shift.status = 'open' then 'to_enter' else 'none' end,
        -- Given back to the client (to «Не пришёл») or used (to «Выполнено»).
        'benefit', case when v_given ? 'client_visit_package_id' then jsonb_build_object('kind', 'package',
                'name_ru', v_given ->> 'plan_name_ru', 'name_ky', v_given ->> 'plan_name_ky', 'name_en', v_given ->> 'plan_name_en')
            when v_given ? 'promotion_id' then (select jsonb_build_object('kind', 'promotion',
                'name_ru', coalesce(p.title_ru, v_given ->> 'promotion_title'), 'name_ky', p.title_ky, 'name_en', p.title_en)
                from (select 1) one left join public.branch_promotions p on p.id = (v_given ->> 'promotion_id')::uuid) end,
        'line', case when v_sign <> 0 then jsonb_build_object('amount', v_line.service_amount, 'discount', v_line.discount_amount,
            'tips', v_line.tip_amount, 'consumables', v_line.consumables_amount, 'payment_method', v_line.payment_method, 'certificate', v_line.certificate_amount,
            -- What it paid before and cannot pay any more: the guest owes it.
            'certificate_short', greatest(least(coalesce((v_kept #>> '{line,certificate_amount}')::numeric, 0), v_line.service_amount - v_line.package_amount + v_line.consumables_amount) - v_line.certificate_amount, 0),
            'restored', v_restored) end,
        -- The owner gives the price (before the benefit); «base» is the one counted here, 0 when nothing says it. A restored line asks nothing.
        'sum', case when v_sign = 1 and not v_restored then jsonb_build_object('base', v_base) end,
        'shift', case when v_shift.id is not null then jsonb_build_object('id', v_shift.id, 'day', v_shift.shift_date, 'status', v_shift.status,
            'revision', v_shift.ledger_revision,
            'before', case when v_sign <> 0 then jsonb_build_object('total', coalesce(v_shift.total_amount, 0),
                'master', coalesce(v_shift.master_share, 0), 'salon', coalesce(v_shift.salon_share, 0)) end,
            'after', case when v_sign <> 0 then jsonb_build_object('total', v_counted.total_amount,
                'master', v_counted.master_share, 'salon', v_counted.salon_share) end) end);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.read_daily_cash_report(p_biz_id uuid, p_actor_id uuid, p_date date, p_branch_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_result jsonb; v_tz text; v_unassigned jsonb;
begin
    if coalesce(nullif(current_setting('role',true),'none'),session_user) not in ('service_role','postgres','supabase_admin') then
        raise exception using errcode='42501',message='FINANCE_FORBIDDEN';
    end if;
    if p_biz_id is null or p_date is null then raise exception using errcode='22023',message='REPORT_SCOPE_OR_RANGE_INVALID'; end if;
    if not public.finance_can_manage_business(p_actor_id,p_biz_id) then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    if p_branch_id is not null and not exists(select 1 from public.branches where id=p_branch_id and biz_id=p_biz_id) then
        raise exception using errcode='42501',message='REPORT_SCOPE_INVALID';
    end if;
    v_tz:=public.finance_business_timezone(p_biz_id);
    with shifts as materialized (
        select sh.id,sh.status,coalesce(sh.branch_id,st.branch_id) as branch_id
        from public.staff_shifts sh join public.staff st on st.id=sh.staff_id and st.biz_id=sh.biz_id
        where sh.biz_id=p_biz_id and sh.shift_date=p_date
    ), raw_lines as materialized (
        -- 20261227090000: the prepaid part of a line (package_amount) is not money of the day; a "package" line
        -- is wholly prepaid, a line with other services keeps the client's method for the rest.
        select s.branch_id,i.payment_method,coalesce(i.service_amount,0) as service,coalesce(i.consumables_amount,0) as consumables,
            coalesce(i.tip_amount,0) as tip,
            case when i.payment_method='package' then coalesce(i.service_amount,0)
                else least(coalesce(i.package_amount,0),coalesce(i.service_amount,0)) end as prepaid,
            i.certificate_amount as certificate
        from shifts s join public.staff_shift_items i on i.shift_id=s.id
    ), lines as materialized (
        -- Where each part of a line's money went (FINANCE_RULES «Способ оплаты и касса»). 20261231930000: what a gift
        -- certificate paid came in on the day it was sold; a «package» line is prepaid whole, only its materials are cash.
        select branch_id,
            case when payment_method in ('cash','package') then service-prepaid+consumables-certificate else 0 end as cash,
            case when payment_method='card' then service-prepaid+consumables-certificate+tip else 0 end as card,
            case when payment_method='transfer' then service-prepaid+consumables-certificate+tip else 0 end as transfer,
            certificate,
            prepaid as package_amount,
            (payment_method='package' or prepaid>0) as package_visit,
            tip,
            case when payment_method in ('cash','package') then tip else 0 end as tip_cash,
            case when payment_method in ('card','transfer') then tip else 0 end as tip_non_cash
        from raw_lines
    ), payouts as materialized (
        select p.branch_id,p.kind,p.amount
        from public.staff_payouts p
        where p.biz_id=p_biz_id and p.method='cash' and (p.paid_at at time zone v_tz)::date=p_date
    ), package_sales as materialized (
        select cvp.branch_id,cvp.sale_price,cvp.payment_method
        from public.client_visit_packages cvp join public.visit_package_plans pl on pl.id=cvp.plan_id
        where pl.biz_id=p_biz_id and cvp.sale_price is not null and (cvp.purchased_at at time zone v_tz)::date=p_date
    ), package_refunds as materialized (
        -- D2: a cancelled sale's refund, on the cancel's business day, in the sale's branch and method.
        select cvp.branch_id,cvp.refund_amount,cvp.payment_method
        from public.client_visit_packages cvp join public.visit_package_plans pl on pl.id=cvp.plan_id
        where pl.biz_id=p_biz_id and cvp.cancelled_at is not null and coalesce(cvp.refund_amount,0)>0
          and (cvp.cancelled_at at time zone v_tz)::date=p_date
    ), certificate_sales as materialized (
        select g.branch_id,g.amount,g.payment_method from public.gift_certificates g
        where g.biz_id=p_biz_id and (g.sold_at at time zone v_tz)::date=p_date
    ), certificate_refunds as materialized (
        select g.branch_id,g.refund_amount,g.payment_method from public.gift_certificates g
        where g.biz_id=p_biz_id and g.refund_amount>0 and (g.cancelled_at at time zone v_tz)::date=p_date
    ), buckets as (
        select b.id,b.name from public.branches b
        where b.biz_id=p_biz_id and (p_branch_id is null or b.id=p_branch_id)
        union all
        -- «Без филиала»: money that has no branch, listed only when there is some and no filter is set.
        select null::uuid,null::text
        where p_branch_id is null and (exists(select 1 from shifts where branch_id is null)
            or exists(select 1 from payouts where branch_id is null) or exists(select 1 from package_sales where branch_id is null)
            or exists(select 1 from package_refunds where branch_id is null)
            or exists(select 1 from certificate_sales where branch_id is null) or exists(select 1 from certificate_refunds where branch_id is null))
    ), per_branch as (
        select k.id,k.name,
            coalesce((select sum(cash) from lines l where l.branch_id is not distinct from k.id),0) as cash,
            coalesce((select sum(card) from lines l where l.branch_id is not distinct from k.id),0) as card,
            coalesce((select sum(transfer) from lines l where l.branch_id is not distinct from k.id),0) as transfer,
            coalesce((select sum(package_amount) from lines l where l.branch_id is not distinct from k.id),0) as package_amount,
            (select count(*) from lines l where l.branch_id is not distinct from k.id and l.package_visit) as package_visits,
            coalesce((select sum(tip) from lines l where l.branch_id is not distinct from k.id),0) as tips,
            coalesce((select sum(tip_cash) from lines l where l.branch_id is not distinct from k.id),0) as tips_cash,
            coalesce((select sum(tip_non_cash) from lines l where l.branch_id is not distinct from k.id),0) as tips_non_cash,
            coalesce((select sum(amount) from payouts p where p.branch_id is not distinct from k.id and p.kind in ('payout','advance')),0) as cash_payouts,
            coalesce((select sum(amount) from payouts p where p.branch_id is not distinct from k.id and p.kind='correction'),0) as cash_corrections,
            coalesce((select sum(sale_price) from package_sales s where s.branch_id is not distinct from k.id),0) as package_sales,
            coalesce((select sum(sale_price) from package_sales s where s.branch_id is not distinct from k.id and s.payment_method='cash'),0) as package_sales_cash,
            coalesce((select sum(refund_amount) from package_refunds r where r.branch_id is not distinct from k.id),0) as package_refunds,
            coalesce((select sum(refund_amount) from package_refunds r where r.branch_id is not distinct from k.id and r.payment_method='cash'),0) as package_refunds_cash,
            coalesce((select sum(certificate) from lines l where l.branch_id is not distinct from k.id),0) as certificate_amount,
            coalesce((select sum(amount) from certificate_sales s where s.branch_id is not distinct from k.id),0) as certificate_sales,
            coalesce((select sum(amount) from certificate_sales s where s.branch_id is not distinct from k.id and s.payment_method='cash'),0) as certificate_sales_cash,
            coalesce((select sum(refund_amount) from certificate_refunds r where r.branch_id is not distinct from k.id),0) as certificate_refunds,
            coalesce((select sum(refund_amount) from certificate_refunds r where r.branch_id is not distinct from k.id and r.payment_method='cash'),0) as certificate_refunds_cash,
            (select count(*) from lines l where l.branch_id is not distinct from k.id) as lines_count,
            (select count(*) from shifts s where s.branch_id is not distinct from k.id) as shifts_count,
            (select count(*) from shifts s where s.branch_id is not distinct from k.id and s.status='open') as open_shifts
        from buckets k
    )
    select jsonb_build_object('date',p_date,
        'branches',coalesce(jsonb_agg(jsonb_build_object('branchId',id,'branchName',name,'noBranch',id is null,
            'cash',cash,'card',card,'transfer',transfer,'nonCash',card+transfer,
            'packageAmount',package_amount,'packageVisits',package_visits,
            'tips',tips,'tipsCash',tips_cash,'tipsNonCash',tips_non_cash,
            'cashPayouts',cash_payouts,'cashCorrections',cash_corrections,
            'packageSales',package_sales,'packageSalesCash',package_sales_cash,
            'packageRefunds',package_refunds,'packageRefundsCash',package_refunds_cash,
            'certificateAmount',certificate_amount,
            'certificateSales',certificate_sales,'certificateSalesCash',certificate_sales_cash,
            'certificateRefunds',certificate_refunds,'certificateRefundsCash',certificate_refunds_cash,
            'expectedCash',cash+package_sales_cash-package_refunds_cash+certificate_sales_cash-certificate_refunds_cash-cash_payouts,
            'linesCount',lines_count,'shiftsCount',shifts_count,'openShifts',open_shifts) order by id is null,name,id),'[]'::jsonb))
        into v_result from per_branch;
    -- Package sales recorded without a branch (also inside the «Без филиала» entry); kept for older clients.
    if p_branch_id is null then
        -- Gross sales; refunds of the day are in the «Без филиала» entry (packageRefunds).
        select jsonb_build_object('total',coalesce(sum(cvp.sale_price),0),
                'cash',coalesce(sum(cvp.sale_price) filter (where cvp.payment_method='cash'),0),'count',count(*))
          into v_unassigned
          from public.client_visit_packages cvp join public.visit_package_plans pl on pl.id=cvp.plan_id
         where pl.biz_id=p_biz_id and cvp.sale_price is not null and cvp.branch_id is null
           and (cvp.purchased_at at time zone v_tz)::date=p_date;
    end if;
    return v_result||jsonb_build_object('unassignedPackageSales',coalesce(v_unassigned,jsonb_build_object('total',0,'cash',0,'count',0)));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.export_shift_lines(p_biz_id uuid, p_actor_id uuid, p_date_from date, p_date_to date, p_branch_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_count integer; v_result jsonb;
begin
    if coalesce(nullif(current_setting('role',true),'none'),session_user) not in ('service_role','postgres','supabase_admin') then
        raise exception using errcode='42501',message='FINANCE_FORBIDDEN';
    end if;
    if p_biz_id is null or p_date_from is null or p_date_to is null or p_date_to-p_date_from not between 0 and 365 then
        raise exception using errcode='22023',message='REPORT_SCOPE_OR_RANGE_INVALID';
    end if;
    if not private.finance_is_business_owner(p_actor_id,p_biz_id) then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    if p_branch_id is not null and not exists(select 1 from public.branches where id=p_branch_id and biz_id=p_biz_id) then
        raise exception using errcode='42501',message='REPORT_SCOPE_INVALID';
    end if;
    -- 20261220090100: 5 000 lines keep the website's JSON answer under the 4.5 MB response limit; the
    -- branch of a line is coalesce(shift branch, staff branch), as in the cash report.
    select count(*) into v_count from public.staff_shift_items i join public.staff_shifts sh on sh.id=i.shift_id
        join public.staff st on st.id=sh.staff_id and st.biz_id=sh.biz_id
        where sh.biz_id=p_biz_id and sh.shift_date between p_date_from and p_date_to
          and (p_branch_id is null or coalesce(sh.branch_id,st.branch_id)=p_branch_id);
    if v_count>5000 then raise exception using errcode='22023',message='REPORT_TOO_LARGE'; end if;
    select coalesce(jsonb_agg(jsonb_build_object(
        'shiftDate',sh.shift_date,'branchName',br.name,'staffName',st.full_name,'shiftStatus',sh.status,'autoClosed',sh.auto_closed,
        'clientName',i.client_name,'serviceName',i.service_name,'serviceAmount',i.service_amount,'discountAmount',i.discount_amount,
        'consumablesAmount',i.consumables_amount,'tipAmount',i.tip_amount,'paymentMethod',i.payment_method,'packageAmount',i.package_amount,'certificateAmount',i.certificate_amount,
        'percentMaster',sh.percent_master,'bookingId',i.booking_id,'createdAt',i.created_at)
        order by sh.shift_date,br.name nulls last,st.full_name,i.created_at,i.id),'[]'::jsonb) into v_result
    from public.staff_shift_items i
    join public.staff_shifts sh on sh.id=i.shift_id
    join public.staff st on st.id=sh.staff_id and st.biz_id=sh.biz_id
    left join public.branches br on br.id=coalesce(sh.branch_id,st.branch_id) and br.biz_id=sh.biz_id
    where sh.biz_id=p_biz_id and sh.shift_date between p_date_from and p_date_to
      and (p_branch_id is null or coalesce(sh.branch_id,st.branch_id)=p_branch_id);
    return v_result;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.business_finance_obligations(p_biz uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    with today as (
        select (now() at time zone public.finance_business_timezone(p_biz))::date as day
    ), accrued as (
        select sh.staff_id, sum(coalesce(sh.master_share, 0) + coalesce((
                   select sum(i.tip_amount) from public.staff_shift_items i
                    where i.shift_id = sh.id and i.payment_method in ('card', 'transfer')), 0)) as amount
          from public.staff_shifts sh where sh.biz_id = p_biz and sh.status = 'closed' group by sh.staff_id
    ), paid as (
        select p.staff_id, sum(p.amount) as amount from public.staff_payouts p where p.biz_id = p_biz group by p.staff_id
    ), balance as (
        select st.id, st.full_name, st.is_active, round(coalesce(a.amount, 0) - coalesce(p.amount, 0), 2) as amount
          from public.staff st left join accrued a on a.staff_id = st.id left join paid p on p.staff_id = st.id
         where st.biz_id = p_biz
    ), packages as (
        select c.id, c.client_id, c.remaining_visits
          from public.client_visit_packages c join public.visit_package_plans p on p.id = c.plan_id, today
         where p.biz_id = p_biz and c.kind = 'prepaid' and c.cancelled_at is null and c.remaining_visits > 0 and c.valid_until >= today.day
    ), certificates as (
        select g.id, private.gift_certificate_left(g.id) as left_amount
          from public.gift_certificates g, today where g.biz_id = p_biz and g.cancelled_at is null and g.valid_until >= today.day
    )
    select jsonb_build_object(
        'open_shifts', coalesce((select jsonb_agg(jsonb_build_object('staff_id', st.id, 'name', st.full_name, 'date', sh.shift_date)
                                        order by sh.shift_date, st.full_name, st.id)
                                   from public.staff_shifts sh join public.staff st on st.id = sh.staff_id
                                  where sh.biz_id = p_biz and sh.status = 'open'), '[]'::jsonb),
        'debts', coalesce((select jsonb_agg(jsonb_build_object('staff_id', b.id, 'name', b.full_name, 'is_active', b.is_active, 'amount', b.amount)
                                  order by b.amount desc, b.full_name, b.id) from balance b where b.amount > 0), '[]'::jsonb),
        'advances', coalesce((select jsonb_agg(jsonb_build_object('staff_id', b.id, 'name', b.full_name, 'amount', -b.amount)
                                     order by b.amount, b.full_name, b.id) from balance b where b.amount < 0), '[]'::jsonb),
        'prepaid_packages', (select count(*) from packages),
        'prepaid_clients', (select count(distinct coalesce(client_id, id)) from packages),
        'prepaid_visits', (select coalesce(sum(remaining_visits), 0) from packages),
        'certificates', (select count(*) from certificates where left_amount > 0),
        'certificates_left', (select coalesce(sum(left_amount), 0) from certificates),
        'unfinished_visits', (select count(*) from public.bookings b
            where b.biz_id = p_biz and b.status = 'confirmed' and b.start_at < now() and b.start_at > now() - interval '30 days'))
$function$
;

CREATE OR REPLACE FUNCTION public.business_section_obligations(p_biz uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    with today as (
        select (now() at time zone coalesce((select nullif(btrim(b.tz), '') from public.businesses b where b.id = p_biz), 'Asia/Bishkek'))::date as day
    ), packages as (
        select c.id, c.client_id, c.remaining_visits
          from public.client_visit_packages c join public.visit_package_plans p on p.id = c.plan_id, today
         where p.biz_id = p_biz and c.cancelled_at is null and c.remaining_visits > 0 and c.valid_until >= today.day
    ), certificates as (
        select g.id, private.gift_certificate_left(g.id) as left_amount
          from public.gift_certificates g, today where g.biz_id = p_biz and g.cancelled_at is null and g.valid_until >= today.day
    ), promotions as (
        select p.id, p.branch_id, (p.valid_to is null or p.valid_to >= today.day) as current
          from public.branch_promotions p, today
         where p.biz_id = p_biz and p.is_active
    )
    select jsonb_build_object(
        'packages', (select count(*) from packages),
        'package_clients', (select count(distinct coalesce(client_id, id)) from packages),
        'package_visits', (select coalesce(sum(remaining_visits), 0) from packages),
        'certificates', (select count(*) from certificates where left_amount > 0),
        'certificates_left', (select coalesce(sum(left_amount), 0) from certificates),
        'promotions', (select count(*) from promotions),
        'promotion_bookings', (select count(*) from public.bookings b
            where b.biz_id = p_biz and b.status in ('hold', 'confirmed') and b.start_at > now() and b.client_id is not null
              and b.branch_id in (select branch_id from promotions where current)))
$function$
;

CREATE OR REPLACE FUNCTION public.set_business_section(p_biz uuid, p_section text, p_on boolean, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET lock_timeout TO '5s'
AS $function$
declare v_row public.business_sections; v_open jsonb;
begin
    if not private.business_section_can_edit(p_biz, p_actor) then
        raise exception using errcode = '42501', message = 'SECTION_FORBIDDEN';
    end if;
    if p_on is null or p_section is null or p_section not in ('supplies', 'visit_packages', 'gift_certificates', 'promotions', 'assistant', 'reports', 'finance') then
        raise exception using errcode = '22023', message = 'SECTION_INVALID';
    end if;
    if p_section = 'promotions' and not p_on then
        -- The rows first, then the section: the order of an update that starts a promotion (its row, then the trigger).
        perform 1 from public.branch_promotions p where p.biz_id = p_biz and p.is_active order by p.id for update;
    end if;
    -- Waits for a sale or a new promotion in flight; a later one sees the new state (private.enforce_section_on).
    perform pg_advisory_xact_lock(hashtextextended('section:' || p_biz::text || ':' || p_section, 0));
    if p_section = 'finance' and not p_on and private.business_section_on(p_biz, 'finance') then
        -- Read after the lock: a shift, a payout or a sale in flight is either committed (and counted) or will be refused.
        v_open := public.business_finance_obligations(p_biz);
        if v_open -> 'open_shifts' <> '[]'::jsonb or v_open -> 'debts' <> '[]'::jsonb or (v_open ->> 'prepaid_packages')::integer > 0
            or (v_open ->> 'certificates')::integer > 0 then
            raise exception using errcode = 'PT409', message = 'SECTION_FINANCE_OPEN';
        end if;
        insert into public.business_finance_off_periods (biz_id, off_from) values (p_biz, now());
    elsif p_section = 'finance' and p_on then
        update public.business_finance_off_periods set off_to = greatest(now(), off_from) where biz_id = p_biz and off_to is null;
    end if;
    -- A repeated press keeps who changed the section and when.
    insert into public.business_sections as s (biz_id, section, is_on, changed_by, changed_at)
    values (p_biz, p_section, p_on, p_actor, now())
    on conflict (biz_id, section) do update
        set is_on = excluded.is_on, changed_by = excluded.changed_by, changed_at = excluded.changed_at
        where s.is_on is distinct from excluded.is_on;
    if p_section = 'promotions' and not p_on then
        -- Stopped, so the salon page, the booking and the apps stop offering them; visits booked by now keep them
        -- (can_use_promotion). clock_timestamp: a booking made while this command waited for a lock counts as made before.
        with stopped as (
            update public.branch_promotions p set is_active = false where p.biz_id = p_biz and p.is_active returning p.id
        )
        insert into public.promotion_section_stops as t (promotion_id, stopped_at)
        select s.id, clock_timestamp() from stopped s
        on conflict (promotion_id) do update set stopped_at = excluded.stopped_at;
    end if;
    select * into v_row from public.business_sections s where s.biz_id = p_biz and s.section = p_section;
    return jsonb_build_object('section', v_row.section, 'is_on', v_row.is_on, 'changed_at', v_row.changed_at);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.init_business_sections(p_biz uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    insert into public.business_sections (biz_id, section, is_on)
    values (p_biz, 'supplies', false), (p_biz, 'visit_packages', false), (p_biz, 'gift_certificates', false)
    on conflict (biz_id, section) do nothing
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
       or exists (select 1 from public.gift_certificates where biz_id = p_biz_id)
       or exists (select 1 from public.client_visit_packages cvp join public.visit_package_plans p on p.id = cvp.plan_id
                   where p.biz_id = p_biz_id) then
        raise exception using errcode = 'P0001', message = 'BUSINESS_HAS_HISTORY';
    end if;

    -- Rows without a cascading path (no foreign key, or RESTRICT to a branch) go first.
    delete from public.staff_branch_assignments where biz_id = p_biz_id;
    delete from public.user_roles where biz_id = p_biz_id;
    update public.businesses set owner_id = null where id = p_biz_id;
    delete from public.businesses where id = p_biz_id;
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
       or exists (select 1 from public.gift_certificates where branch_id = p_branch_id)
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
    delete from public.staff_branch_assignments where branch_id = p_branch_id;
    delete from public.services where branch_id = p_branch_id;
    -- Working hours, branch admins, unused promotions and metrics cascade with the branch.
    delete from public.branches where id = p_branch_id and biz_id = p_biz_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.forget_old_journals(p_days integer, p_limit integer DEFAULT 5000)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare
    v_before timestamptz;
    v_total integer := 0;
    v_count integer;
begin
    if coalesce(p_days, 0) not between 30 and 3650 or coalesce(p_limit, 0) not between 1 and 20000 then
        raise exception using errcode = '22023', message = 'RETENTION_ARGUMENT_INVALID';
    end if;
    v_before := now() - make_interval(days => p_days);

    -- The journal of client notes keeps who did what and when; what was written and the ends of numbers go (client_card_audit_guard
    -- lets exactly this change through).
    update public.business_client_audit set before_body = null, after_body = null, other_masked_phone = null
     where id in (select a.id from public.business_client_audit a
                   where a.at < v_before and (a.before_body is not null or a.after_body is not null or a.other_masked_phone is not null)
                   limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;
    -- Notes a business deleted.
    delete from public.business_client_notes
     where id in (select n.id from public.business_client_notes n where n.deleted_at < v_before limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;

    -- An administrator opened a number or added a client. Who was given the rights and when stays.
    delete from public.business_admin_log
     where id in (select l.id from public.business_admin_log l
                   where l.action in ('phone', 'client_added', 'client_known') and l.created_at < v_before
                   limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;

    delete from public.telegram_auth_audit_log
     where id in (select l.id from public.telegram_auth_audit_log l where l.created_at < v_before limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;

    -- Applications keep the name of the business, the decision and its date.
    update public.business_registration_applications
       set contact_name = '', phone = '', email = null, comment = null, directory_links = '{}'::jsonb, review_note = null
     where id in (select a.id from public.business_registration_applications a
                   where greatest(a.created_at, a.updated_at, a.reviewed_at) < v_before
                     and (a.contact_name <> '' or a.phone <> '' or a.email is not null or a.comment is not null
                          or a.directory_links <> '{}'::jsonb or a.review_note is not null)
                   limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;
    update public.business_role_applications
       set applicant_name = null, applicant_email = null, applicant_phone = null, message = null, evidence_links = '{}'::jsonb,
           review_note = null
     where id in (select a.id from public.business_role_applications a
                   where greatest(a.created_at, a.updated_at, a.reviewed_at) < v_before
                     and (a.applicant_name is not null or a.applicant_email is not null or a.applicant_phone is not null
                          or a.message is not null or a.evidence_links <> '{}'::jsonb or a.review_note is not null)
                   limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;
    delete from public.application_moderation_actions
     where id in (select m.id from public.application_moderation_actions m where m.created_at < v_before limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;

    -- Commands of the platform (block, unblock, delete) with their reasons. While a person is blocked, the command stays.
    delete from public.user_lifecycle_commands
     where user_id in (select c.user_id from public.user_lifecycle_commands c
                        where c.completed and c.completed_at < v_before
                          and not exists (select 1 from public.user_suspensions s where s.user_id = c.user_id)
                        limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;

    -- Names typed on a gift certificate and the words of its refund, a year after it ended (20261231930000). The money stays.
    update public.gift_certificates set recipient_name = null, giver_name = null, cancel_reason = case when cancelled_at is not null then '' end
     where id in (select g.id from public.gift_certificates g
                   where coalesce(g.cancelled_at::date, g.valid_until) < v_before::date and (g.recipient_name is not null or g.giver_name is not null or g.cancel_reason <> '')
                   limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    return v_total + v_count;
end;
$function$
;

-- ---------------------------------------------------------------- 8. who may call
revoke all on function
    private.gift_certificate_left(uuid, uuid),
    private.apply_certificate_to_line(),
    private.log_certificate_line(),
    private.assert_certificate_manager(uuid, uuid),
    private.new_gift_certificate_code(),
    private.gift_certificate_code(text),
    private.gift_certificate_json(uuid),
    private.lock_gift_certificate(uuid, uuid, uuid, integer),
    public.sell_gift_certificate(uuid, uuid, numeric, text, uuid, text, text, uuid),
    public.extend_gift_certificate(uuid, uuid, uuid, integer, date),
    public.reissue_gift_certificate(uuid, uuid, uuid, integer),
    public.cancel_gift_certificate(uuid, uuid, uuid, integer, text, numeric),
    public.set_shift_line_certificate(uuid, uuid, uuid, uuid, text, bigint),
    public.read_gift_certificate_page(text, uuid),
    public.list_gift_certificates(uuid, uuid, boolean, text, timestamptz, uuid, integer),
    public.read_gift_certificate(uuid, uuid, uuid),
    public.read_gift_certificate_finance(uuid, uuid, date, date, uuid)
    from public, anon, authenticated, service_role;
grant execute on function
    public.sell_gift_certificate(uuid, uuid, numeric, text, uuid, text, text, uuid),
    public.extend_gift_certificate(uuid, uuid, uuid, integer, date),
    public.reissue_gift_certificate(uuid, uuid, uuid, integer),
    public.cancel_gift_certificate(uuid, uuid, uuid, integer, text, numeric),
    public.set_shift_line_certificate(uuid, uuid, uuid, uuid, text, bigint),
    public.read_gift_certificate_page(text, uuid),
    public.list_gift_certificates(uuid, uuid, boolean, text, timestamptz, uuid, integer),
    public.read_gift_certificate(uuid, uuid, uuid),
    public.read_gift_certificate_finance(uuid, uuid, date, date, uuid)
    to service_role;

notify pgrst, 'reload schema';
commit;

-- Was the WhatsApp sign-in code delivered (docs/BUGS.md, B-019)? Meta accepts a code and may then not deliver it; until
-- now only the error log knew. «Здоровье системы» of the super-admin shows the last codes with what Meta answered.
--
-- 1. public.whatsapp_code_sends: one row per code handed to Meta. No phone, no account and no code: the last four digits
--    to find the person's attempt, and a SHA-256 of Meta's message id (the id itself contains the phone). Kept 30 days.
-- 2. public.record_whatsapp_code_send: after the send (accepted) or Meta's refusal. Clears the rows past 30 days.
-- 3. public.record_whatsapp_code_statuses: the status callbacks of Meta; ids of other messages are ignored.
--
-- Rollback: drop function public.record_whatsapp_code_statuses(jsonb);
--   drop function public.record_whatsapp_code_send(text, text, text, text); drop table public.whatsapp_code_sends;

begin;

set local lock_timeout = '5s';

create table public.whatsapp_code_sends (
    id uuid primary key default gen_random_uuid(),
    purpose text not null check (purpose in ('login', 'profile')),
    phone_tail text not null check (phone_tail ~ '^[0-9]{4}$'),
    message_hash text unique check (message_hash ~ '^[a-f0-9]{64}$'),
    status text not null check (status in ('accepted', 'delivered', 'failed')),
    error_code text check (error_code ~ '^whatsapp_[a-z0-9]{1,20}$'),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
comment on table public.whatsapp_code_sends is
    'WhatsApp sign-in codes handed to Meta and whether they were delivered. No phone, account or code. 30 days.';
create index whatsapp_code_sends_created_at_idx on public.whatsapp_code_sends (created_at desc);
alter table public.whatsapp_code_sends enable row level security;
revoke all on table public.whatsapp_code_sends from public, anon, authenticated, service_role;
grant select on table public.whatsapp_code_sends to service_role;

create function public.record_whatsapp_code_send(p_purpose text, p_phone_tail text, p_message_hash text, p_error_code text)
returns void
language sql
security definer
set search_path to 'pg_catalog'
as $$
    delete from public.whatsapp_code_sends where created_at < now() - interval '30 days';
    insert into public.whatsapp_code_sends (purpose, phone_tail, message_hash, status, error_code)
    values (p_purpose, p_phone_tail, p_message_hash, case when p_error_code is null then 'accepted' else 'failed' end, p_error_code)
    on conflict (message_hash) do nothing;
$$;
comment on function public.record_whatsapp_code_send(text, text, text, text) is
    'A sign-in code went to Meta: accepted, or refused with its error code.';
revoke all on function public.record_whatsapp_code_send(text, text, text, text) from public, anon, authenticated;
grant execute on function public.record_whatsapp_code_send(text, text, text, text) to service_role;

-- p_statuses: [{"hash", "status": "delivered" | "failed", "error_code"}]. Callbacks repeat and come out of order: a
-- delivered code stays delivered, whatever comes later.
create function public.record_whatsapp_code_statuses(p_statuses jsonb)
returns integer
language plpgsql
security definer
set search_path to 'pg_catalog'
as $$
declare
    v_changed integer;
begin
    if jsonb_typeof(p_statuses) is distinct from 'array' or jsonb_array_length(p_statuses) > 200 then
        raise exception using errcode = '22023', message = 'INVALID_STATUSES';
    end if;
    with given as (
        select distinct on (s.hash) s.hash, s.status, s.error_code
        from jsonb_to_recordset(p_statuses) as s(hash text, status text, error_code text)
        where s.status in ('delivered', 'failed')
        order by s.hash, (s.status = 'delivered') desc
    )
    update public.whatsapp_code_sends c
    set status = g.status, error_code = case when g.status = 'failed' then g.error_code end, updated_at = now()
    from given g
    where c.message_hash = g.hash and c.status <> 'delivered' and c.status <> g.status;
    get diagnostics v_changed = row_count;
    return v_changed;
end;
$$;
comment on function public.record_whatsapp_code_statuses(jsonb) is
    'What Meta reported about sign-in codes; ids of other messages change nothing.';
revoke all on function public.record_whatsapp_code_statuses(jsonb) from public, anon, authenticated;
grant execute on function public.record_whatsapp_code_statuses(jsonb) to service_role;

commit;

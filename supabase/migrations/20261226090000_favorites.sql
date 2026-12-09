-- Favorites («Избранное», favorites CONTRACT §2A, SPEC A, owner decision of 10 December 2026).
--
-- A client saves salon branches. One table, client_favorites (client, branch, business): the website and
-- the app read the same rows through the web API (FAVORITES_ENABLED; every route answers 503 before it).
--
-- Data
--   client_favorites   primary key (client_id, branch_id); biz_id is copied from the branch by favorite_add
--                      and backed by the tenant_reference_guard trigger (20261118110000), so it always equals
--                      branches.biz_id. Deleting the user, the branch or the business removes the row
--                      (cascade); a closed branch or a business that takes no online bookings keeps it
--                      (favorite_list says bookable = false).
--   RLS: a signed-in client may select only its own rows; nobody but the service role writes (no write
--   grants), and the UIs use the API anyway.
--
-- Functions (service role only; the API passes the session's user as p_client):
--   favorite_add(p_client, p_branch)       {ok, added, count} | {ok:false, error:'FAVORITE_LIMIT', limit:100};
--                                          branch missing / inactive / business not approved: P0002
--                                          FAVORITE_BRANCH_NOT_FOUND. Lock order: the client's advisory
--                                          lock, then the branch row FOR SHARE, then count and insert, so
--                                          two adds at 99 cannot both pass the limit. Re-adding is a no-op.
--   favorite_remove(p_client, p_branch)    {ok, removed, count}; idempotent, works for closed branches.
--   favorite_branch_ids(p_client)          uuid[] (the hearts).
--   favorite_list(p_client)                {items:[…]} ordered by the last paid visit in the branch (newest
--                                          first, none last), then added_at newest first. Read-only.
--   business_favorite_stats(p_biz)         {total (distinct clients), branches:[{branch_id, count}]}; no
--                                          names or contacts.
--
-- Rollback (nothing else depends on these objects):
--   drop function public.favorite_add(uuid, uuid), public.favorite_remove(uuid, uuid),
--   public.favorite_branch_ids(uuid), public.favorite_list(uuid), public.business_favorite_stats(uuid);
--   drop table public.client_favorites;
--   then `supabase migration repair --status reverted 20261226090000`, regenerate
--   apps/web/src/types/supabase.ts and the function catalog. Re-running this file changes nothing.
begin;
set local lock_timeout = '5s';

create table if not exists public.client_favorites (
    client_id  uuid        not null references auth.users(id) on delete cascade,
    branch_id  uuid        not null references public.branches(id) on delete cascade,
    biz_id     uuid        not null references public.businesses(id) on delete cascade,
    created_at timestamptz not null default now(),
    primary key (client_id, branch_id)
);
create index if not exists client_favorites_biz_idx on public.client_favorites (biz_id);
create index if not exists client_favorites_branch_idx on public.client_favorites (branch_id);
comment on table public.client_favorites is
    'Favorites («Избранное», docs/FAVORITES.md): branches a client saved. Written only by favorite_add/favorite_remove (service role); a client reads its own rows.';

-- biz_id must be the branch's business (20261118110000).
drop trigger if exists tenant_reference_guard on public.client_favorites;
create trigger tenant_reference_guard before insert or update on public.client_favorites
    for each row execute function private.tenant_reference_guard('branch_id:branches');

alter table public.client_favorites enable row level security;
drop policy if exists client_favorites_own_select on public.client_favorites;
create policy client_favorites_own_select on public.client_favorites for select to authenticated
    using (client_id = (select auth.uid()));
revoke all on table public.client_favorites from public, anon, authenticated, service_role;
grant select on table public.client_favorites to authenticated, service_role;

-- ---------------------------------------------------------------- functions
create or replace function public.favorite_add(p_client uuid, p_branch uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_biz uuid;
    v_count integer;
    v_added integer;
begin
    if p_client is null or p_branch is null then
        raise exception 'FAVORITE_INVALID' using errcode = '22023';
    end if;
    -- One client's adds run one after another: the limit check and the insert see each other.
    perform pg_advisory_xact_lock(hashtextextended('favorites:' || p_client::text, 0));
    select br.biz_id into v_biz
      from public.branches br
      join public.businesses z on z.id = br.biz_id
     where br.id = p_branch and br.is_active is true and z.is_approved is true
       for share of br;
    if not found then
        raise exception 'FAVORITE_BRANCH_NOT_FOUND' using errcode = 'P0002';
    end if;
    if exists (select 1 from public.client_favorites f where f.client_id = p_client and f.branch_id = p_branch) then
        select count(*)::int into v_count from public.client_favorites f where f.client_id = p_client;
        return jsonb_build_object('ok', true, 'added', false, 'count', v_count);
    end if;
    select count(*)::int into v_count from public.client_favorites f where f.client_id = p_client;
    if v_count >= 100 then
        return jsonb_build_object('ok', false, 'error', 'FAVORITE_LIMIT', 'limit', 100);
    end if;
    insert into public.client_favorites (client_id, branch_id, biz_id) values (p_client, p_branch, v_biz)
    on conflict (client_id, branch_id) do nothing;
    get diagnostics v_added = row_count;
    return jsonb_build_object('ok', true, 'added', v_added > 0, 'count', v_count + v_added);
end;
$$;

create or replace function public.favorite_remove(p_client uuid, p_branch uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_removed integer;
    v_count integer;
begin
    if p_client is null or p_branch is null then
        raise exception 'FAVORITE_INVALID' using errcode = '22023';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('favorites:' || p_client::text, 0));
    delete from public.client_favorites where client_id = p_client and branch_id = p_branch;
    get diagnostics v_removed = row_count;
    select count(*)::int into v_count from public.client_favorites f where f.client_id = p_client;
    return jsonb_build_object('ok', true, 'removed', v_removed > 0, 'count', v_count);
end;
$$;

create or replace function public.favorite_branch_ids(p_client uuid)
returns uuid[]
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select coalesce(array_agg(f.branch_id order by f.created_at desc, f.branch_id), '{}'::uuid[])
      from public.client_favorites f
     where f.client_id = p_client;
$$;

create or replace function public.favorite_list(p_client uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select jsonb_build_object('items', coalesce(jsonb_agg(item order by last_visit_at desc nulls last, added_at desc, branch_id), '[]'::jsonb))
      from (
        select f.branch_id, f.created_at as added_at, v.last_visit_at,
               jsonb_build_object(
                   'branch_id', f.branch_id,
                   'biz_id', f.biz_id,
                   'business', jsonb_build_object('slug', z.slug, 'name', z.name, 'logo_url', z.logo_url,
                                                  'cover_url', z.cover_url, 'review_avg', z.review_avg,
                                                  'review_count', coalesce(z.review_count, 0)),
                   'branch', jsonb_build_object('name', br.name, 'address', br.address, 'is_active', coalesce(br.is_active, false)),
                   'bookable', coalesce(br.is_active, false) and public.business_is_bookable(f.biz_id),
                   'last_visit_at', v.last_visit_at,
                   'added_at', f.created_at) as item
          from public.client_favorites f
          join public.branches br on br.id = f.branch_id
          join public.businesses z on z.id = f.biz_id
          left join lateral (
              select max(b.start_at) as last_visit_at
                from public.bookings b
               where b.client_id = p_client and b.branch_id = f.branch_id and b.status = 'paid'
          ) v on true
         where f.client_id = p_client
         order by v.last_visit_at desc nulls last, f.created_at desc, f.branch_id
         limit 100
      ) rows;
$$;

create or replace function public.business_favorite_stats(p_biz uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select jsonb_build_object(
        'total', (select count(distinct f.client_id)::int from public.client_favorites f where f.biz_id = p_biz),
        'branches', coalesce((select jsonb_agg(jsonb_build_object('branch_id', c.branch_id, 'count', c.n) order by c.n desc, c.branch_id)
                                from (select f.branch_id, count(*)::int as n from public.client_favorites f
                                       where f.biz_id = p_biz group by f.branch_id) c), '[]'::jsonb));
$$;

-- ---------------------------------------------------------------- grants: service role only
revoke all on function public.favorite_add(uuid, uuid), public.favorite_remove(uuid, uuid),
    public.favorite_branch_ids(uuid), public.favorite_list(uuid), public.business_favorite_stats(uuid)
    from public, anon, authenticated, service_role;
grant execute on function public.favorite_add(uuid, uuid), public.favorite_remove(uuid, uuid),
    public.favorite_branch_ids(uuid), public.favorite_list(uuid), public.business_favorite_stats(uuid)
    to service_role;

comment on function public.favorite_add(uuid, uuid) is
    'Adds an active branch of an approved business to the client''s favorites (limit 100, idempotent): {ok, added, count} or {ok:false, error:FAVORITE_LIMIT, limit}. Service role only.';
comment on function public.favorite_remove(uuid, uuid) is
    'Removes a branch from the client''s favorites (idempotent): {ok, removed, count}. Service role only.';
comment on function public.favorite_branch_ids(uuid) is
    'The branch ids in the client''s favorites. Service role only.';
comment on function public.favorite_list(uuid) is
    'The client''s favorites with business, branch, bookable and the last paid visit in the branch; read-only. Service role only.';
comment on function public.business_favorite_stats(uuid) is
    'How many distinct clients keep a branch of the business in favorites, and per branch; no names. Service role only.';

commit;

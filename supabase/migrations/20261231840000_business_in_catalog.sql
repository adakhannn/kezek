-- «Показывать в каталоге»: a place that opens only by its link (docs/EXAMPLE_PLACE.md).
--
-- businesses.in_catalog (true by default). False takes the place out of every list of places: the home page, the search, the kinds of service, the map and
-- «рядом» of the site and of the app, the sitemap, the ranking of masters, the choice of a place in WhatsApp and Telegram. Its page, booking, live queue,
-- reviews and cabinet stay as they are. Made for «Пример», the invented salon the platform shows to owners; a super-admin switches it on the page of the
-- business in the admin panel. is_approved = false hides a business completely, as before.
--
--   * public_bookable_business_ids() is the base of all the lists of the site and of the app: the condition stands there once.
--     business_is_bookable(uuid), the question about one place (its page, favourites, «Записаться снова»), does not change.
--   * whatsapp_assistant_choose_salons offers such a place only to a client who has already been there.
--
-- ORDER: before the site that reads the column (the page of a place, the admin panel). The former site works with the new database.
-- Rollback: the former site first; then create public_bookable_business_ids again from 20261130090000 and whatsapp_assistant_choose_salons from
-- 20261231150000, drop trigger businesses_guard_catalog_column on public.businesses; alter table public.businesses drop column in_catalog.
-- Checked by scripts/test-public-bookable-businesses-isolated.cjs, test-whatsapp-assistant-isolated.cjs and test-telegram-assistant-isolated.cjs.
begin;
-- Below deadlock_timeout (1 s): the table is read by every page.
set local lock_timeout = '800ms';

alter table public.businesses add column in_catalog boolean not null default true;
comment on column public.businesses.in_catalog is
    'false = the place opens only by its link: no list of places shows it (docs/EXAMPLE_PLACE.md). Written by a super-admin in the admin panel.';
-- anon and authenticated read businesses by column (20261117150000, 20261117170000): the public page tells search engines not to index such a place.
grant select (in_catalog) on table public.businesses to anon, authenticated;
create trigger businesses_guard_catalog_column before insert or update on public.businesses
    for each row execute function private.guard_server_only_columns('in_catalog=true');

create or replace function public.public_bookable_business_ids()
returns uuid[]
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select coalesce(array_agg(b.id order by b.id), '{}'::uuid[])
    from public.businesses b
    where b.is_approved is true
      and b.in_catalog
      and public.business_is_bookable(b.id);
$$;
comment on function public.public_bookable_business_ids() is
    'The approved businesses the public catalog lists: those a client can book (business_is_bookable) and that are shown in the catalogue (businesses.in_catalog).';
revoke all on function public.public_bookable_business_ids() from public;
grant execute on function public.public_bookable_business_ids() to anon, authenticated, service_role;

-- As in 20261231150000 but for the condition on in_catalog.
create or replace function public.whatsapp_assistant_choose_salons(p_phone_hash text, p_client uuid, p_exclude uuid, p_query text,
                                                        p_channel text default 'whatsapp')
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
set statement_timeout = '4s'
as $$
declare
    c_per_hour constant integer := 20;
    c_rows constant integer := 10;
    v_count integer;
    v_query text[];
    v_salons jsonb := '[]'::jsonb;
    v_biz record;
begin
    perform private.whatsapp_assistant_service_guard();
    if p_channel is null or p_channel not in ('whatsapp', 'telegram') then
        raise exception using errcode = '22023', message = 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID';
    end if;
    if p_phone_hash is null or p_phone_hash !~ '^[0-9a-f]{64}$' or char_length(coalesce(p_query, '')) > 4096 then
        raise exception using errcode = '22023', message = 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID';
    end if;
    insert into public.whatsapp_assistant_contacts as c (phone_hash, choice_window_at, choice_count)
    values (p_phone_hash, now(), 1)
    on conflict (phone_hash) do update set
        choice_count = case when c.choice_window_at > now() - interval '1 hour' then least(c.choice_count + 1, c_per_hour + 1) else 1 end,
        choice_window_at = case when c.choice_window_at > now() - interval '1 hour' then c.choice_window_at else now() end
    returning c.choice_count into v_count;
    if v_count > c_per_hour then
        return jsonb_build_object('limited', true, 'salons', v_salons);
    end if;
    if not private.booking_chat_global(p_channel) then
        return jsonb_build_object('limited', false, 'salons', v_salons);
    end if;
    if p_query is not null then
        v_query := private.salon_name_words(left(p_query, 100));
        if char_length(array_to_string(v_query, '')) < 2 then
            return jsonb_build_object('limited', false, 'salons', v_salons);
        end if;
    end if;
    for v_biz in
        with past as (
            select k.biz_id, max(k.start_at) as last_at
              from public.bookings k
             where k.client_id = p_client and k.status <> 'cancelled'
             group by k.biz_id
        )
        select b.id, b.name, p.last_at is not null as past,
               coalesce(nullif(btrim(b.address), ''),
                        (select btrim(r.address) from public.branches r
                          where r.biz_id = b.id and r.is_active and btrim(r.address) <> ''
                          order by r.created_at nulls last, r.id limit 1)) as address
          from public.businesses b
          left join past p on p.biz_id = b.id
         cross join lateral (select private.salon_name_words(b.name) as words) n
         where case p_channel when 'telegram' then b.telegram_assistant_enabled else b.whatsapp_assistant_enabled end and coalesce(b.is_approved, false) and b.id is distinct from p_exclude
           and b.name ~ '[^[:space:]]'
           -- A place out of the catalogue is offered only to a client who has already been there.
           and (b.in_catalog or p.last_at is not null)
           and (v_query is null
                or starts_with(array_to_string(n.words, ''), array_to_string(v_query, ''))
                or not exists (select 1 from unnest(v_query) q
                                where not exists (select 1 from unnest(n.words) w where starts_with(w, q))))
         order by p.last_at desc nulls last, lower(b.name), b.id
    loop
        -- The one availability rule of the channel (the business page button uses it too).
        if (select s.available from private.booking_chat_state(v_biz.id, p_channel) s) then
            v_salons := v_salons || jsonb_build_object('biz_id', v_biz.id, 'name', v_biz.name, 'address', v_biz.address, 'past', v_biz.past);
            exit when jsonb_array_length(v_salons) >= c_rows;
        end if;
    end loop;
    return jsonb_build_object('limited', false, 'salons', v_salons);
end;
$$;
revoke all on function public.whatsapp_assistant_choose_salons(text, uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.whatsapp_assistant_choose_salons(text, uuid, uuid, text, text) to service_role;
comment on function public.whatsapp_assistant_choose_salons(text, uuid, uuid, text, text) is
    'Booking assistant: up to 10 businesses that take bookings in the channel now, for a list or a search by name; one out of the catalogue only for its own client; 20 calls an hour per sender. Service role. 20261231840000.';

commit;

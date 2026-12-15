-- «Запись через WhatsApp»: choosing another salon inside the chat (docs/assistant/WHATSAPP_ASSISTANT.md, «Смена салона»).
--
-- «другой салон» answers with a WhatsApp list of salons; a name typed in the next 15 minutes searches them; only a tap
-- (or a salon code) binds the conversation to another salon. The webhook routing (whatsapp_assistant_receive) is not
-- touched: a list row is a button of ours («wa1:s:<salon id>»), a typed name is free text of a live conversation, because
-- the number stays bound to its present salon until a row is tapped.
--
-- 1. whatsapp_assistant_contacts, three columns (no text, no number, no salon list is stored):
--      choosing_until    the choosing state: a text sent before this time is a salon name, not a question to the chat;
--      choice_window_at, choice_count    the hourly limit of lists and searches.
-- 2. private.salon_name_words(text)                     a name or a query as comparable words (case, ё, ң ө ү folded).
-- 3. public.whatsapp_assistant_choose_salons(p_phone_hash, p_client, p_exclude, p_query)   service role only.
--      {limited, salons: [{biz_id, name, address, past}]}: at most 10 salons that can answer in WhatsApp now
--      (private.whatsapp_assistant_state().available: platform switch, approved, the salon's toggle, the client chat in
--      the tariff and messages left); the salons p_client has booked at come first, the latest first, then by name.
--      address: the salon's own, or (the field is deprecated, empty for new salons) the one of its oldest active branch
--      that has an address; salons with the same name differ by it. A salon with a blank name is not listed.
--      p_client is the one account that owns the number by verified data, null when there is none or several.
--      p_query null = the list; otherwise every word of it starts a word of the name. No model, no quota: 20 calls an
--      hour per number, then {limited: true}.
--
-- Compatible both ways: the code before this migration ignores the columns; the code after it, on a database without
-- them, keeps the old «open the salon page» answer.
--
-- Rollback:
--   drop function public.whatsapp_assistant_choose_salons(text, uuid, uuid, text);
--   drop function private.salon_name_words(text);
--   alter table public.whatsapp_assistant_contacts drop column choosing_until, drop column choice_window_at,
--       drop column choice_count;
begin;
set local lock_timeout = '5s';

alter table public.whatsapp_assistant_contacts
    add column choosing_until timestamptz,
    add column choice_window_at timestamptz,
    add column choice_count integer not null default 0 check (choice_count >= 0);
comment on column public.whatsapp_assistant_contacts.choosing_until is
    'The number is choosing another salon until this time: its free text is a salon name (20261231140000).';
comment on column public.whatsapp_assistant_contacts.choice_window_at is
    'Start of the hour in which choice_count salon lists and searches were made (20261231140000).';
comment on column public.whatsapp_assistant_contacts.choice_count is
    'Salon lists and searches of this number in the current hour, 20 at most (20261231140000).';

-- Generic words («салон») are dropped unless nothing else is left.
create function private.salon_name_words(p_text text)
returns text[]
language sql
immutable
set search_path = pg_catalog
as $$
    with words as (
        select w.word, w.n
          from regexp_split_to_table(translate(lower(coalesce(p_text, '')), 'ёңөү', 'еноу'), '[^a-z0-9а-я]+')
               with ordinality as w(word, n)
         where w.word <> ''
    )
    select coalesce(
        (select array_agg(word order by n) from words where word not in ('салон', 'салону', 'салонго', 'salon')),
        (select array_agg(word order by n) from words),
        '{}'::text[]);
$$;
revoke all on function private.salon_name_words(text) from public, anon, authenticated;

create function public.whatsapp_assistant_choose_salons(p_phone_hash text, p_client uuid, p_exclude uuid, p_query text)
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
    if not private.whatsapp_assistant_global() then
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
         where b.whatsapp_assistant_enabled and coalesce(b.is_approved, false) and b.id is distinct from p_exclude
           and b.name ~ '[^[:space:]]'
           and (v_query is null
                or starts_with(array_to_string(n.words, ''), array_to_string(v_query, ''))
                or not exists (select 1 from unnest(v_query) q
                                where not exists (select 1 from unnest(n.words) w where starts_with(w, q))))
         order by p.last_at desc nulls last, lower(b.name), b.id
    loop
        -- The one availability rule of the WhatsApp booking (the salon page button uses it too).
        if (select s.available from private.whatsapp_assistant_state(v_biz.id) s) then
            v_salons := v_salons || jsonb_build_object('biz_id', v_biz.id, 'name', v_biz.name, 'address', v_biz.address, 'past', v_biz.past);
            exit when jsonb_array_length(v_salons) >= c_rows;
        end if;
    end loop;
    return jsonb_build_object('limited', false, 'salons', v_salons);
end;
$$;
revoke all on function public.whatsapp_assistant_choose_salons(text, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.whatsapp_assistant_choose_salons(text, uuid, uuid, text) to service_role;
comment on function public.whatsapp_assistant_choose_salons(text, uuid, uuid, text) is
    'WhatsApp booking: up to 10 salons that take WhatsApp bookings now, for a list or a search by name; 20 calls an hour per number. Service role. 20261231140000.';

commit;

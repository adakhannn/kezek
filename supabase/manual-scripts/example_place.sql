-- «Салон «Пример»», kelchi.kg/b/primer: the invented place the owner of Kelchi shows to the owner of a salon
-- («так будет выглядеть ваша страница»). What it is and how to show it: docs/EXAMPLE_PLACE.md.
--
-- Rows, not schema. Needs businesses.in_catalog (20261231840000): the place opens only by its link, the lists and
-- the search engines do not have it. Safe to run again: the texts, the prices and the switches come back as below,
-- the bookings, the queue, the masters and their weeks stay. Touches nothing but this place.
--
-- The place belongs to the account that owns «Тестовый бизнес 2»; on another database name the account first:
--   set kezek.example_owner = '<user id>';
do $example$
declare
    v_biz constant uuid := '7072696d-6572-4000-8000-000000000001';
    v_branch constant uuid := '7072696d-6572-4000-8000-000000000002';
    v_owner uuid := coalesce(
        nullif(current_setting('kezek.example_owner', true), '')::uuid,
        (select b.owner_id from public.businesses b where b.slug = 'testovyy-biznes-2'));
begin
    if v_owner is null then
        raise exception 'EXAMPLE_OWNER_UNKNOWN: set kezek.example_owner to the account that will show the place';
    end if;
    if exists (select 1 from public.businesses b where b.slug = 'primer' and b.id <> v_biz) then
        raise exception 'EXAMPLE_SLUG_TAKEN: another business has the address /b/primer';
    end if;

    insert into public.businesses (
        id, name, slug, tz, categories, description, cover_url, contact_whatsapp,
        is_approved, in_catalog, ranking_opt_out, owner_id, created_by_user_id, creation_source, branch_limit,
        review_requests_enabled, return_reminders_enabled, weekly_digest_email, weekly_digest_push,
        walk_in_queue_mode, walk_in_requires_shift, walk_in_join_radius_m, shift_open_radius_m
    ) values (
        v_biz, 'Салон «Пример»', 'primer', 'Asia/Bishkek',
        array['zhenskaya-parikmaherskaya', 'barbershop', 'manikyur-pedikyur', 'brovi-resnitsy'],
        -- Both languages together stay under 240 characters: a longer text is folded, and the Kyrgyz half would be out of sight.
        'Это пример: салон, мастера и цены придуманы. Запишитесь и посмотрите, как это видит клиент. Запись мы отменим.'
            || E'\n\n' || 'Бул үлгү: салон, чеберлер, баалар ойдон чыгарылган. Жазылып көрүңүз, кардарга ушундай көрүнөт. Жазылууну биз жокко чыгарабыз.',
        'https://kelchi.kg/for-business/example-cover.png',
        '+996500574029', -- the support number of Kelchi, already on every page of the site
        true, false, true, v_owner, v_owner, 'admin_manual', 1,
        false, false, false, false,
        'clients', false, null, null
    )
    on conflict (id) do update set
        name = excluded.name, slug = excluded.slug, tz = excluded.tz, categories = excluded.categories,
        description = excluded.description, cover_url = excluded.cover_url, contact_whatsapp = excluded.contact_whatsapp,
        is_approved = excluded.is_approved, in_catalog = excluded.in_catalog, ranking_opt_out = excluded.ranking_opt_out,
        review_requests_enabled = excluded.review_requests_enabled, return_reminders_enabled = excluded.return_reminders_enabled,
        weekly_digest_email = excluded.weekly_digest_email, weekly_digest_push = excluded.weekly_digest_push,
        walk_in_queue_mode = excluded.walk_in_queue_mode, walk_in_requires_shift = excluded.walk_in_requires_shift,
        walk_in_join_radius_m = excluded.walk_in_join_radius_m, shift_open_radius_m = excluded.shift_open_radius_m;

    insert into public.user_roles (user_id, biz_id, role_id)
    select v_owner, v_biz, r.id from public.roles r where r.key = 'owner'
    on conflict do nothing;
    perform public.init_business_sections(v_biz);

    -- Nobody should set out for it, so the place of the address says what it is; the way leads to the map of the city.
    -- (The limits of branches and masters are asked before a conflict is seen: a row that exists is not inserted again.)
    if not exists (select 1 from public.branches where id = v_branch) then
        insert into public.branches (id, biz_id, name) values (v_branch, v_biz, 'Центр');
    end if;
    update public.branches set
        name = 'Центр', address = 'Здесь будет ваш адрес', city = 'osh', is_active = true, directory_links = '{"2gis": "https://2gis.kg/osh"}'
    where id = v_branch;
    insert into public.branch_working_hours (biz_id, branch_id, day_of_week, intervals, breaks)
    select v_biz, v_branch, day, '[{"start": "10:00", "end": "20:00"}]', '[]' from generate_series(0, 6) as day
    on conflict (biz_id, branch_id, day_of_week) do update set intervals = excluded.intervals, breaks = excluded.breaks;

    insert into public.staff (id, biz_id, branch_id, full_name, is_active)
    select ('7072696d-6572-4000-8000-0000000000a' || m.n)::uuid, v_biz, v_branch, m.name, true
    from (values (1, 'Айгуль'), (2, 'Бакыт'), (3, 'Нурай'), (4, 'Салтанат')) as m(n, name)
    where not exists (select 1 from public.staff s where s.id = ('7072696d-6572-4000-8000-0000000000a' || m.n)::uuid);
    insert into public.staff_branch_assignments (id, biz_id, staff_id, branch_id, valid_from)
    select ('7072696d-6572-4000-8000-0000000000b' || n)::uuid, v_biz, ('7072696d-6572-4000-8000-0000000000a' || n)::uuid, v_branch, date '2026-12-01'
    from generate_series(1, 4) as n
    on conflict (id) do nothing;

    -- The week of each master, days 1 (Monday) to 7: at least three of the four work on any day.
    insert into public.staff_schedule_versions (id, staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by)
    select ('7072696d-6572-4000-8000-0000000000e' || w.n)::uuid, ('7072696d-6572-4000-8000-0000000000a' || w.n)::uuid,
        v_biz, v_branch, 'week', date '2026-12-01',
        (select jsonb_object_agg(day::text, case when day = w.day_off
                then '{"intervals": [], "breaks": []}'::jsonb
                else jsonb_build_object(
                    'intervals', jsonb_build_array(jsonb_build_object('start', w.opens, 'end', w.closes)),
                    'breaks', jsonb_build_array(jsonb_build_object('start', w.lunch, 'end', w.lunch_end))) end)
         from generate_series(1, 7) as day),
        1, v_owner
    from (values
        (1, 1, '10:00', '19:00', '13:00', '14:00'),
        (2, 2, '10:00', '20:00', '14:00', '15:00'),
        (3, 7, '10:00', '19:00', '14:00', '15:00'),
        (4, 3, '11:00', '20:00', '15:00', '16:00')
    ) as w(n, day_off, opens, closes, lunch, lunch_end)
    where not exists (select 1 from public.staff_schedule_versions v where v.staff_id = ('7072696d-6572-4000-8000-0000000000a' || w.n)::uuid);

    create temporary table example_services on commit drop as
    select ('7072696d-6572-4000-8000-0000000000c' || s.key)::uuid as id, ('7072696d-6572-4000-8000-0000000000a' || s.master)::uuid as staff_id, s.*
    from (values
        ('1', 1, 'hair', 'women', 'Женская стрижка', 'Аялдардын чачын кыркуу', 'Women''s haircut', 60, 700, 700),
        ('2', 1, 'hair', 'women', 'Укладка', 'Чач жасалгалоо', 'Styling', 45, 700, 700),
        ('3', 1, 'hair', 'women', 'Окрашивание', 'Чач боёо', 'Colouring', 120, 2500, 4500),
        ('4', 2, 'barber', 'men', 'Мужская стрижка', 'Эркектердин чачын кыркуу', 'Men''s haircut', 45, 500, 500),
        ('5', 2, 'barber', 'men', 'Стрижка и борода', 'Чач жана сакал кыркуу', 'Haircut and beard', 60, 700, 700),
        ('6', 2, 'barber', 'all', 'Детская стрижка', 'Балдардын чачын кыркуу', 'Kids'' haircut', 30, 350, 350),
        ('7', 3, 'nails', 'all', 'Маникюр', 'Маникюр', 'Manicure', 45, 500, 500),
        ('8', 3, 'nails', 'women', 'Маникюр с покрытием', 'Гель-лак менен маникюр', 'Manicure with gel polish', 90, 900, 900),
        ('9', 3, 'nails', 'all', 'Педикюр', 'Педикюр', 'Pedicure', 75, 1200, 1200),
        ('a', 4, 'brows_lashes', 'all', 'Коррекция бровей', 'Кашты тегиздөө', 'Eyebrow shaping', 30, 300, 300),
        ('b', 4, 'brows_lashes', 'women', 'Окрашивание бровей', 'Каш боёо', 'Eyebrow tint', 30, 350, 350),
        ('c', 4, 'brows_lashes', 'women', 'Ламинирование ресниц', 'Кирпикти ламинациялоо', 'Lash lift', 60, 1200, 1200)
    ) as s(key, master, specialty, audience, name_ru, name_ky, name_en, minutes, price_from, price_to);
    insert into public.services (id, biz_id, branch_id, name_ru, name_ky, name_en, duration_min, price_from, price_to, active, audience, specialty_id)
    select s.id, v_biz, v_branch, s.name_ru, s.name_ky, s.name_en, s.minutes, s.price_from, s.price_to, true, s.audience, sp.id
    from example_services s left join public.specialties sp on sp.slug = s.specialty
    on conflict (id) do update set
        name_ru = excluded.name_ru, name_ky = excluded.name_ky, name_en = excluded.name_en, duration_min = excluded.duration_min,
        price_from = excluded.price_from, price_to = excluded.price_to, active = excluded.active, audience = excluded.audience,
        specialty_id = excluded.specialty_id;
    insert into public.service_staff (service_id, staff_id, is_active)
    select id, staff_id, true from example_services
    on conflict (service_id, staff_id) do update set is_active = true;

    if not public.business_is_bookable(v_biz) then
        raise exception 'EXAMPLE_NOT_BOOKABLE: the place is made, but a client could not book there';
    end if;
end
$example$;

select b.slug, b.in_catalog, b.is_approved, public.business_is_bookable(b.id) as bookable,
    b.id = any (public.public_bookable_business_ids()) as in_public_list,
    (select count(*) from public.staff s where s.biz_id = b.id and s.is_active) as masters,
    (select count(*) from public.services s where s.biz_id = b.id and s.active) as services,
    (select count(*) from public.bookings k where k.biz_id = b.id) as bookings
from public.businesses b where b.slug = 'primer';

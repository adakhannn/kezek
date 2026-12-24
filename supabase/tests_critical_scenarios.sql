-- Сквозные SQL-сценарии на полной цепочке миграций: закрытие смены, акции при оплате, рейтинги и день бизнеса в его часовом поясе.
-- Запуск: `pnpm test:sql` с локальным SUPABASE_DB_URL. Runner выполняет файл в одной транзакции и
-- откатывает её, так что тестовые строки и пересчитанные рейтинги не остаются. CI запускает его в
-- db_bootstrap на базе, собранной из baseline, миграций и seed.
-- При успехе выводятся только NOTICE; при ошибке любой сценарий падает с EXCEPTION.
-- Команды вызываются так, как их вызывает backend: с JWT-ролью service_role.

-----------------------------
-- 1. Закрытие смены командой сервера (гарантия, без клиентов)
-----------------------------

do $$
declare
    v_biz_id uuid;
    v_branch_id uuid;
    v_staff_id uuid;
    v_shift_id uuid;
    v_tz text;
    v_day date;
    v_revision bigint;
    v_settings jsonb;
    v_calculation jsonb;
    v_result jsonb;
    v_shift record;
begin
    raise notice '[TEST 1] Старт теста закрытия смены без клиентов и с гарантией';
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);

    insert into public.businesses (name, slug, is_approved)
    values ('TEST_BIZ_FOR_SHIFTS', 'test-biz-for-shifts', true)
    returning id into v_biz_id;

    insert into public.branches (biz_id, name, is_active)
    values (v_biz_id, 'TEST_BRANCH_FOR_SHIFTS', true)
    returning id into v_branch_id;

    insert into public.staff (biz_id, branch_id, full_name, is_active, hourly_rate, percent_master, percent_salon)
    values (v_biz_id, v_branch_id, 'TEST STAFF SHIFTS', true, 100, 60, 40)
    returning id into v_staff_id;

    -- Вчерашняя смена по часовому поясу бизнеса, 09:00–17:00, без клиентов.
    v_tz := public.finance_business_timezone(v_biz_id);
    v_day := (now() at time zone v_tz)::date - 1;
    insert into public.staff_shifts (staff_id, biz_id, branch_id, status, opened_at, shift_date, total_amount, consumables_amount)
    values (v_staff_id, v_biz_id, v_branch_id, 'open', (v_day + time '09:00') at time zone v_tz, v_day, 0, 0)
    returning id, ledger_revision into v_shift_id, v_revision;

    -- Расчёт делает core-domain на сервере: 8 часов по 100 сом без выручки дают гарантию 800,
    -- и вся она — доплата. Команда проверяет смену, настройки и день и сохраняет результат.
    select jsonb_build_object('percent_master', percent_master, 'percent_salon', percent_salon, 'hourly_rate', hourly_rate)
    into v_settings
    from public.staff
    where id = v_staff_id;
    v_calculation := jsonb_build_object(
        'totalAmount', 0, 'totalConsumables', 0, 'normalizedPercentMaster', 60, 'normalizedPercentSalon', 40,
        'finalMasterShare', 800, 'finalSalonShare', -800, 'hoursWorked', 8, 'hourlyRate', 100,
        'guaranteedAmount', 800, 'topupAmount', 800, 'closedAt', (v_day + time '17:00') at time zone v_tz);
    v_result := public.close_staff_shift_command(v_shift_id, null, v_revision, v_settings, v_calculation);
    if v_result ->> 'ok' is distinct from 'true' then
        raise exception '[TEST 1] Команда закрытия вернула %', v_result;
    end if;

    select * into v_shift from public.staff_shifts where id = v_shift_id;
    if v_shift.status <> 'closed' or v_shift.guaranteed_amount <> 800 or v_shift.topup_amount <> 800
    -- Клиентов нет: доплату до гарантии платит салон, поэтому его доля отрицательная (private.shift_money).
        or v_shift.master_share <> 800 or v_shift.salon_share <> -800 or v_shift.hours_worked <> 8 then
        raise exception '[TEST 1] Смена сохранена неверно: status %, гарантия %, доплата %, мастер %, салон %, часы %',
            v_shift.status, v_shift.guaranteed_amount, v_shift.topup_amount, v_shift.master_share, v_shift.salon_share, v_shift.hours_worked;
    end if;

    -- Повторная команда не закрывает смену второй раз.
    v_result := public.close_staff_shift_command(v_shift_id, null, v_revision, v_settings, v_calculation);
    if v_result ->> 'action' is distinct from 'already_closed' then
        raise exception '[TEST 1] Повторное закрытие должно вернуть already_closed, получили %', v_result;
    end if;

    raise notice '[TEST 1] OK — гарантированная смена без клиентов закрывается командой и сохраняется корректно';
end;
$$;


-----------------------------
-- 2. Применение промо при переходе брони в paid
-----------------------------

do $$
declare
    v_biz_id uuid;
    v_branch_id uuid;
    v_staff_id uuid;
    v_client_id uuid := gen_random_uuid();
    v_service_id uuid;
    v_booking_id uuid;
    v_result jsonb;
    v_booking record;
begin
    raise notice '[TEST 2] Старт теста применения промо при статусе paid';
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);

    -- 2.1. бизнес, филиал, сотрудник с назначением в филиал, клиент-аккаунт и услуга за 1000
    insert into public.businesses (name, slug, is_approved)
    values ('TEST_BIZ_FOR_PROMO', 'test-biz-for-promo', true)
    returning id into v_biz_id;

    insert into public.branches (biz_id, name, is_active)
    values (v_biz_id, 'TEST_BRANCH_FOR_PROMO', true)
    returning id into v_branch_id;

    insert into public.staff (biz_id, branch_id, full_name, is_active)
    values (v_biz_id, v_branch_id, 'TEST STAFF PROMO', true)
    returning id into v_staff_id;

    insert into public.staff_branch_assignments (biz_id, staff_id, branch_id, valid_from)
    values (v_biz_id, v_staff_id, v_branch_id, current_date - 30);

    insert into auth.users (id, email)
    values (v_client_id, 'test-promo-client@example.test');

    insert into public.services (biz_id, branch_id, name_ru, duration_min, price_from, price_to, active)
    values (v_biz_id, v_branch_id, 'TEST SERVICE', 30, 1000, 1000, true)
    returning id into v_service_id;

    -- 2.2. промо "первая услуга со скидкой 50%" в этом филиале
    insert into public.branch_promotions (branch_id, biz_id, promotion_type, title_ru, params, is_active)
    values (v_branch_id, v_biz_id, 'first_visit_discount', 'Тест: первая услуга 50%', jsonb_build_object('discount_percent', 50), true);

    -- 2.3. подтверждённая бронь, которую сервер переводит в paid после визита, как на практике:
    -- она уже закончилась, но в счёт своих же визитов не входит (ENG-123)
    insert into public.bookings (biz_id, branch_id, staff_id, client_id, service_id, start_at, end_at, status)
    values (v_biz_id, v_branch_id, v_staff_id, v_client_id, v_service_id,
        now() - interval '1 hour', now() - interval '30 minutes', 'confirmed')
    returning id into v_booking_id;

    v_result := public.update_booking_status_with_promotion(v_booking_id, 'paid');

    select status, promotion_applied into v_booking from public.bookings where id = v_booking_id;
    if v_booking.status <> 'paid' then
        raise exception '[TEST 2] После update_booking_status_with_promotion статус должен быть paid, получили %', v_booking.status;
    end if;

    if v_result ->> 'applied' is distinct from 'true' or (v_result ->> 'final_amount')::numeric <> 500 then
        raise exception '[TEST 2] Ожидали final_amount = 500 (скидка 50%% от 1000), получили %', v_result;
    end if;

    if (v_booking.promotion_applied ->> 'final_amount')::numeric is distinct from 500 then
        raise exception '[TEST 2] Бронь должна хранить применённое промо с final_amount = 500, получили %', v_booking.promotion_applied;
    end if;

    raise notice '[TEST 2] OK — промо first_visit_discount применяется при переходе в paid и корректно считает сумму';
end;
$$;


-----------------------------
-- 3. Инициализация и пересчет рейтингов
-----------------------------

do $$
declare
    v_today date := current_date;
    v_staff_id uuid;
    v_biz_id uuid;
    v_branch_id uuid;
    v_has_rating boolean;
begin
    raise notice '[TEST 3] Старт теста инициализации и пересчета рейтингов';

    -- 3.1. создаем минимальный бизнес/филиал/сотрудника без рейтингов
    insert into public.businesses (name, slug, is_approved, rating_score)
    values ('TEST_BIZ_FOR_RATINGS', 'test-biz-for-ratings', true, null)
    returning id into v_biz_id;

    insert into public.branches (biz_id, name, is_active, rating_score)
    values (v_biz_id, 'TEST_BRANCH_FOR_RATINGS', true, null)
    returning id into v_branch_id;

    insert into public.staff (biz_id, branch_id, full_name, is_active, rating_score)
    values (v_biz_id, v_branch_id, 'TEST STAFF RATINGS', true, null)
    returning id into v_staff_id;

    -- 3.2. запускаем инициализацию всех рейтингов
    perform public.initialize_all_ratings(30);

    -- Ratings v2 (docs/RATINGS_V2.md §2): без смен, клиентов и отзывов дней нет, а без истории индекс
    -- остаётся NULL («Пока нет данных»), а не 50 по умолчанию.
    select exists (
        select 1 from public.staff where id = v_staff_id and rating_score is not null
    ) into v_has_rating;

    if v_has_rating then
        raise exception '[TEST 3] Сотрудник без смен, клиентов и отзывов должен остаться без индекса (NULL), а не получить значение по умолчанию';
    end if;

    if exists (select 1 from public.staff_day_metrics where staff_id = v_staff_id) then
        raise exception '[TEST 3] Пустые дни не должны записываться в staff_day_metrics';
    end if;

    if exists (select 1 from public.branches where id = v_branch_id and rating_score is not null)
       or exists (select 1 from public.businesses where id = v_biz_id and rating_score is not null) then
        raise exception '[TEST 3] Филиал и бизнес без истории должны остаться без индекса (NULL)';
    end if;

    -- 3.3. проверяем, что дневные метрики могут быть посчитаны за конкретную дату
    perform public.recalculate_ratings_for_date(v_today);

    raise notice '[TEST 3] OK — инициализация и пересчет рейтингов выполняются без ошибок, без истории индекс NULL';
end;
$$;


-----------------------------
-- 4. Комплексный тест: смены + промо + рейтинги за несколько дней
-----------------------------

do $$
declare
    v_biz_id uuid;
    v_branch_id uuid;
    v_staff_id uuid;
    v_client_id uuid := gen_random_uuid();
    v_service_id uuid;
    v_booking_id uuid;
    v_date_1 date := current_date - 3;
    v_date_2 date := current_date - 2;
    v_date_3 date := current_date - 1;
    v_initial_rating numeric;
    v_rating_after_work numeric;
    v_metrics_count integer;
    v_result numeric;
begin
    raise notice '[TEST 4] Старт комплексного теста: смены + промо + рейтинги за несколько дней';
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);

    -- 4.1. Создаем тестовую инфраструктуру
    insert into public.businesses (name, slug, is_approved)
    values ('TEST_BIZ_COMPLEX', 'test-biz-complex', true)
    returning id into v_biz_id;

    insert into public.branches (biz_id, name, is_active)
    values (v_biz_id, 'TEST_BRANCH_COMPLEX', true)
    returning id into v_branch_id;

    insert into public.staff (biz_id, branch_id, full_name, is_active, hourly_rate, percent_master, percent_salon)
    values (v_biz_id, v_branch_id, 'TEST STAFF COMPLEX', true, 100, 60, 40)
    returning id into v_staff_id;

    insert into public.staff_branch_assignments (biz_id, staff_id, branch_id, valid_from)
    values (v_biz_id, v_staff_id, v_branch_id, current_date - 30);

    insert into auth.users (id, email)
    values (v_client_id, 'test-complex-client@example.test');

    insert into public.services (biz_id, branch_id, name_ru, duration_min, price_from, price_to, active)
    values (v_biz_id, v_branch_id, 'TEST SERVICE COMPLEX', 30, 1000, 1000, true)
    returning id into v_service_id;

    -- 4.2. Создаем промо "седьмая услуга бесплатно"
    insert into public.branch_promotions (branch_id, biz_id, promotion_type, title_ru, params, is_active)
    values (v_branch_id, v_biz_id, 'free_after_n_visits', 'Тест: седьмая услуга бесплатно', jsonb_build_object('visit_count', 7), true);

    -- 4.3. Симулируем 5 оплаченных посещений за 3 дня, в 10:00 и 11:00; шестое и седьмое оплачиваются ниже
    for i in 1..5 loop
        insert into public.bookings (biz_id, branch_id, staff_id, client_id, service_id, start_at, end_at, status)
        values (
            v_biz_id,
            v_branch_id,
            v_staff_id,
            v_client_id,
            v_service_id,
            (v_date_1 + (i - 1) % 3)::timestamp + make_interval(hours => 10 + (i - 1) / 3),
            (v_date_1 + (i - 1) % 3)::timestamp + make_interval(hours => 10 + (i - 1) / 3, mins => 30),
            'paid'
        );
    end loop;

    -- 4.4. Создаем закрытые смены за эти дни с клиентами
    for i in 1..3 loop
        insert into public.staff_shifts (
            staff_id, biz_id, branch_id, status, opened_at, shift_date,
            total_amount, consumables_amount, hours_worked, hourly_rate,
            master_share, salon_share, closed_at
        )
        values (
            v_staff_id,
            v_biz_id,
            v_branch_id,
            'closed',
            (v_date_1 + (i - 1))::timestamp + make_interval(hours => 9),
            v_date_1 + (i - 1),
            2000 * i, -- выручка растет
            100 * i,   -- расходники растут
            8,         -- 8 часов
            100,       -- ставка
            1200 * i,  -- доля мастера (60% от выручки)
            800 * i + 100 * i, -- доля салона (40% + расходники)
            (v_date_1 + (i - 1))::timestamp + make_interval(hours => 17)
        );
    end loop;

    -- 4.5. Инициализируем рейтинги
    perform public.initialize_all_ratings(30);

    select rating_score into v_initial_rating
    from public.staff
    where id = v_staff_id;

    if v_initial_rating is null or v_initial_rating <= 0 then
        raise exception '[TEST 4] После инициализации у сотрудника должен быть рейтинг > 0, получили %', v_initial_rating;
    end if;

    -- 4.6. Пересчитываем метрики за последние 3 дня
    perform public.calculate_staff_day_metrics(v_staff_id, v_date_1);
    perform public.calculate_staff_day_metrics(v_staff_id, v_date_2);
    perform public.calculate_staff_day_metrics(v_staff_id, v_date_3);

    -- 4.7. Пересчитываем рейтинг сотрудника
    perform public.calculate_staff_rating(v_staff_id);

    select rating_score into v_rating_after_work
    from public.staff
    where id = v_staff_id;

    if v_rating_after_work is null or v_rating_after_work <= 0 then
        raise exception '[TEST 4] После работы у сотрудника должен быть рейтинг > 0, получили %', v_rating_after_work;
    end if;

    -- 4.8. Проверяем, что метрики созданы
    select count(*) into v_metrics_count
    from public.staff_day_metrics
    where staff_id = v_staff_id
      and metric_date in (v_date_1, v_date_2, v_date_3);

    if v_metrics_count < 3 then
        raise exception '[TEST 4] Ожидали минимум 3 дневные метрики, получили %', v_metrics_count;
    end if;

    -- 4.9. Шестое посещение уже закончилось, когда его отмечают оплаченным: промо не срабатывает.
    -- Оплачиваемая бронь не входит в счёт своих же визитов (ENG-123), иначе бесплатным был бы шестой.
    insert into public.bookings (biz_id, branch_id, staff_id, client_id, service_id, start_at, end_at, status)
    values (v_biz_id, v_branch_id, v_staff_id, v_client_id, v_service_id,
        now() - interval '3 hours', now() - interval '150 minutes', 'confirmed')
    returning id into v_booking_id;

    perform public.update_booking_status_with_promotion(v_booking_id, 'paid');

    if exists (select 1 from public.bookings where id = v_booking_id and (status <> 'paid' or promotion_applied is not null)) then
        raise exception '[TEST 4] Шестое посещение должно быть оплачено без промо';
    end if;

    -- 4.10. Создаем 7-е посещение (должно сработать промо "седьмая услуга бесплатно")
    insert into public.bookings (biz_id, branch_id, staff_id, client_id, service_id, start_at, end_at, status)
    values (
        v_biz_id,
        v_branch_id,
        v_staff_id,
        v_client_id,
        v_service_id,
        now() - interval '1 hour',
        now() - interval '30 minutes',
        'confirmed'
    )
    returning id into v_booking_id;

    -- Применяем промо
    perform public.update_booking_status_with_promotion(v_booking_id, 'paid');

    -- Проверяем, что промо применилось
    select (promotion_applied ->> 'final_amount')::numeric
    into v_result
    from public.bookings
    where id = v_booking_id;

    if v_result is null or v_result <> 0 then
        raise exception '[TEST 4] Ожидали final_amount = 0 (седьмая услуга бесплатно), получили %', v_result;
    end if;

    raise notice '[TEST 4] OK — комплексный тест пройден: смены, промо и рейтинги работают корректно вместе';
end;
$$;


-----------------------------
-- 5. Тест рейтингов при отсутствии активности (периоды без метрик)
-----------------------------

do $$
declare
    v_biz_id uuid;
    v_branch_id uuid;
    v_staff_id uuid;
    v_initial_rating numeric := 75.0;
    v_rating_after_pause numeric;
begin
    raise notice '[TEST 5] Старт теста рейтингов при отсутствии активности';

    -- 5.1. Создаем тестовую инфраструктуру
    insert into public.businesses (name, slug, is_approved)
    values ('TEST_BIZ_INACTIVE', 'test-biz-inactive', true)
    returning id into v_biz_id;

    insert into public.branches (biz_id, name, is_active)
    values (v_biz_id, 'TEST_BRANCH_INACTIVE', true)
    returning id into v_branch_id;

    insert into public.staff (biz_id, branch_id, full_name, is_active, rating_score)
    values (v_biz_id, v_branch_id, 'TEST STAFF INACTIVE', true, v_initial_rating)
    returning id into v_staff_id;

    -- 5.2. Убеждаемся, что нет метрик за последние 30 дней
    delete from public.staff_day_metrics
    where staff_id = v_staff_id;

    -- 5.3. Пересчитываем рейтинг (должен сохранить последний известный рейтинг)
    perform public.calculate_staff_rating(v_staff_id);

    select rating_score into v_rating_after_pause
    from public.staff
    where id = v_staff_id;

    -- Проверяем, что рейтинг сохранился (не упал до 0)
    if v_rating_after_pause is null or v_rating_after_pause <> v_initial_rating then
        raise exception '[TEST 5] Ожидали сохранение рейтинга % при отсутствии метрик, получили %', v_initial_rating, v_rating_after_pause;
    end if;

    raise notice '[TEST 5] OK — рейтинг сохраняется при отсутствии активности';
end;
$$;

-----------------------------
-- 6. День бизнеса в его собственном часовом поясе (ARCH-11, 20261125100000)
-----------------------------

do $$
declare
    v_biz_id uuid;
    v_branch_id uuid;
    v_staff_id uuid;
    v_client_a uuid := gen_random_uuid();
    v_client_b uuid := gen_random_uuid();
    v_service_id uuid;
    v_booking_a uuid;
    v_clients integer;
    v_receipt_tz text;
    v_far_tz text;
    v_far_biz uuid;
    v_far_branch uuid;
    v_far_today date;
    v_promo_today uuid;
    v_promo_yesterday uuid;
begin
    raise notice '[TEST 6] Старт теста дня бизнеса в его часовом поясе';
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    perform set_config('TimeZone', 'UTC', true);

    -- 6.1. Бизнес в Europe/Moscow (UTC+3, Бишкек UTC+6); мастер без явного расписания (старая модель)
    -- назначен в филиал с 11 января 2026 года.
    insert into public.businesses (name, slug, is_approved, tz)
    values ('TEST_BIZ_MOSCOW', 'test-biz-moscow-tz', true, 'Europe/Moscow')
    returning id into v_biz_id;
    insert into public.branches (biz_id, name, is_active)
    values (v_biz_id, 'TEST_BRANCH_MOSCOW', true)
    returning id into v_branch_id;
    insert into public.staff (biz_id, branch_id, full_name, is_active)
    values (v_biz_id, v_branch_id, 'TEST STAFF MOSCOW', true)
    returning id into v_staff_id;
    insert into public.staff_branch_assignments (biz_id, staff_id, branch_id, valid_from)
    values (v_biz_id, v_staff_id, v_branch_id, date '2026-01-11');
    insert into auth.users (id, email) values
        (v_client_a, 'test-tz-client-a@example.test'),
        (v_client_b, 'test-tz-client-b@example.test');
    insert into public.services (biz_id, branch_id, name_ru, duration_min, price_from, price_to, active)
    values (v_biz_id, v_branch_id, 'TEST SERVICE TZ', 30, 1000, 1000, true)
    returning id into v_service_id;

    -- 6.2. 22:30 UTC 10 января — уже 11 января 01:30 в Москве: назначение с 11-го её допускает
    -- (по дате UTC это было бы 10-е и бронь отклонялась бы).
    insert into public.bookings (biz_id, branch_id, staff_id, client_id, service_id, start_at, end_at, status)
    values (v_biz_id, v_branch_id, v_staff_id, v_client_a, v_service_id,
        timestamptz '2026-01-10 22:30+00', timestamptz '2026-01-10 23:00+00', 'confirmed')
    returning id into v_booking_a;
    -- 20:30 UTC 11 января — 23:30 11-го в Москве, но уже 02:30 12-го в Бишкеке.
    insert into public.bookings (biz_id, branch_id, staff_id, client_id, service_id, start_at, end_at, status)
    values (v_biz_id, v_branch_id, v_staff_id, v_client_b, v_service_id,
        timestamptz '2026-01-11 20:30+00', timestamptz '2026-01-11 21:00+00', 'confirmed');

    -- 6.3. Дневная метрика мастера за 11 января по московскому дню: оба клиента.
    perform public.calculate_staff_day_metrics(v_staff_id, date '2026-01-11');
    select clients_count into v_clients from public.staff_day_metrics
    where staff_id = v_staff_id and metric_date = date '2026-01-11';
    if v_clients is distinct from 2 then
        raise exception '[TEST 6] За 11 января по московскому дню ожидали 2 клиента, получили %', v_clients;
    end if;

    -- 6.4. Гостевой чек отдаёт часовой пояс бизнеса.
    select r.tz into v_receipt_tz from public.booking_receipt_public(v_booking_a) r;
    if v_receipt_tz is distinct from 'Europe/Moscow' then
        raise exception '[TEST 6] booking_receipt_public должен вернуть Europe/Moscow, получили %', v_receipt_tz;
    end if;

    -- 6.5. Срок акции — «сегодня» бизнеса, а не дата UTC: зона, где сейчас другой календарный день.
    v_far_tz := case when extract(hour from now() at time zone 'UTC') >= 11 then 'Pacific/Kiritimati' else 'Pacific/Pago_Pago' end;
    v_far_today := (now() at time zone v_far_tz)::date;
    if v_far_today = (now() at time zone 'UTC')::date then
        raise exception '[TEST 6] Зона % должна жить в другом дне, чем UTC', v_far_tz;
    end if;
    insert into public.businesses (name, slug, is_approved, tz)
    values ('TEST_BIZ_FAR_TZ', 'test-biz-far-tz', true, v_far_tz)
    returning id into v_far_biz;
    insert into public.branches (biz_id, name, is_active)
    values (v_far_biz, 'TEST_BRANCH_FAR_TZ', true)
    returning id into v_far_branch;
    insert into public.branch_promotions (branch_id, biz_id, promotion_type, title_ru, params, is_active, valid_from, valid_to)
    values (v_far_branch, v_far_biz, 'first_visit_discount', 'Тест: только сегодня', jsonb_build_object('discount_percent', 10), true, v_far_today, v_far_today)
    returning id into v_promo_today;
    insert into public.branch_promotions (branch_id, biz_id, promotion_type, title_ru, params, is_active, valid_from, valid_to)
    values (v_far_branch, v_far_biz, 'first_visit_discount', 'Тест: закончилась вчера', jsonb_build_object('discount_percent', 10), true, v_far_today - 1, v_far_today - 1)
    returning id into v_promo_yesterday;
    if not public.can_use_promotion(v_client_a, v_far_branch, v_promo_today, null) then
        raise exception '[TEST 6] Акция на сегодня бизнеса (% в %) должна действовать', v_far_today, v_far_tz;
    end if;
    if public.can_use_promotion(v_client_a, v_far_branch, v_promo_yesterday, null) then
        raise exception '[TEST 6] Акция, закончившаяся вчера по дню бизнеса (% в %), не должна действовать', v_far_today, v_far_tz;
    end if;

    raise notice '[TEST 6] OK — метрики, назначения, акции и чек считают день в часовом поясе бизнеса';
end;
$$;

-----------------------------
-- 7. Мастера сверх лимита тарифа не принимают онлайн-запись (20261205090000)
-----------------------------

do $$
declare
    v_owner uuid := gen_random_uuid();
    v_biz_id uuid;
    v_branch_id uuid;
    v_first uuid;
    v_second uuid;
    v_third uuid;
    v_hidden uuid[];
begin
    raise notice '[TEST 7] Старт: мастера сверх лимита тарифа скрыты из онлайн-записи';
    insert into auth.users (id, email) values (v_owner, 'owner-' || v_owner || '@kezek.test');
    insert into public.businesses (name, slug, is_approved, owner_id, tz)
    values ('TEST_BIZ_OVER_LIMIT', 'test-biz-over-limit', true, v_owner, 'Asia/Bishkek') returning id into v_biz_id;
    insert into public.branches (biz_id, name, is_active) values (v_biz_id, 'Филиал', true) returning id into v_branch_id;

    -- Before launch nothing is hidden, whatever the count.
    update public.billing_settings set launched_at = null;
    insert into public.staff (biz_id, branch_id, full_name, is_active, created_at) values (v_biz_id, v_branch_id, 'Первый', true, now() - interval '3 days') returning id into v_first;
    insert into public.staff (biz_id, branch_id, full_name, is_active, created_at) values (v_biz_id, v_branch_id, 'Второй', true, now() - interval '2 days') returning id into v_second;
    insert into public.staff (biz_id, branch_id, full_name, is_active, created_at) values (v_biz_id, v_branch_id, 'Третий', true, now() - interval '1 day') returning id into v_third;
    if cardinality(private.online_hidden_staff(v_biz_id, null)) <> 0 then
        raise exception '[TEST 7] До запуска тарифов никто не скрыт';
    end if;

    -- After launch on Start (2 active masters) the last added is hidden from clients and guests.
    update public.billing_settings set launched_at = now() - interval '1 minute';
    insert into public.business_subscriptions (biz_id, plan_code, status) values (v_biz_id, 'start', 'free')
        on conflict (biz_id) do update set plan_code = 'start', status = 'free', trial_ends_at = null,
            current_period_start = null, current_period_end = null, grace_ends_at = null;
    v_hidden := private.online_hidden_staff(v_biz_id, null);
    if v_hidden is distinct from array[v_third] then
        raise exception '[TEST 7] На «Старте» скрыт должен быть только последний добавленный мастер, получили %', v_hidden;
    end if;
    -- The owner's choice (20261206090000) goes first: keep the second and the third, the first is hidden.
    perform public.set_online_staff(v_biz_id, array[v_third, v_second], v_owner);
    v_hidden := private.online_hidden_staff(v_biz_id, null);
    if v_hidden is distinct from array[v_first] then
        raise exception '[TEST 7] Выбор владельца должен оставить онлайн второго и третьего, скрыт первый, получили %', v_hidden;
    end if;
    begin
        perform public.set_online_staff(v_biz_id, array[v_first, v_second, v_third], v_owner);
        raise exception '[TEST 7] Больше лимита оставить онлайн нельзя';
    exception when others then
        if sqlerrm not like 'BILLING_ONLINE_STAFF_OVER_LIMIT:2%' then raise; end if;
    end;
    -- The owner still sees and books every master.
    if cardinality(private.online_hidden_staff(v_biz_id, v_owner)) <> 0 then
        raise exception '[TEST 7] Владелец должен видеть всех мастеров';
    end if;
    -- A plan with room hides nobody.
    update public.business_subscriptions set plan_code = 'studio', status = 'active', billing_cycle = 'month',
        current_period_start = now(), current_period_end = now() + interval '1 month' where biz_id = v_biz_id;
    if cardinality(private.online_hidden_staff(v_biz_id, null)) <> 0 then
        raise exception '[TEST 7] На «Студии» (5 мастеров) никто не скрыт';
    end if;
    raise notice '[TEST 7] Готово';
end $$;

-----------------------------
-- 8. Возврат оплаченного вперёд продления не обрывает текущий период (20261207090000)
-----------------------------

do $$
declare
    v_owner uuid := gen_random_uuid();
    v_biz_id uuid;
    v_end timestamptz;
    v_inv jsonb;
    v_pay jsonb;
    v_sub record;
begin
    raise notice '[TEST 8] Старт: возврат продления, оплаченного вперёд';
    insert into auth.users (id, email) values (v_owner, 'owner-' || v_owner || '@kezek.test');
    insert into public.businesses (name, slug, is_approved, owner_id, tz)
    values ('TEST_BIZ_REFUND_AHEAD', 'test-biz-refund-ahead', true, v_owner, 'Asia/Bishkek') returning id into v_biz_id;
    update public.billing_settings set launched_at = now() - interval '1 minute',
        seller = '{"name":"TEST","inn":"00000000000000","account":"1","bank_name":"B","bik":"1","address":"A"}'::jsonb,
        offer_version = coalesce(offer_version, 'test-1');
    v_end := now() + interval '5 days';
    perform public.admin_set_subscription(v_biz_id, 'studio', 'active', 'month', v_end, 'test setup', v_owner);
    perform public.set_billing_buyer(v_biz_id, 'ИП Тест', '00000000000000', 'Ош, улица 1', v_owner);
    perform public.accept_billing_offer(v_biz_id, v_owner, (select offer_version from public.billing_settings where id), null, null);
    v_inv := public.issue_billing_invoice(v_biz_id, 'studio', 'month', 'renewal', v_owner, null);
    v_pay := public.report_billing_payment((v_inv->>'id')::uuid, v_biz_id, 'bank_transfer', current_date, 'R-8', null, null, null, v_owner);
    perform public.confirm_billing_payment((v_pay->>'id')::uuid, v_owner, null);
    perform public.record_billing_refund((v_pay->>'id')::uuid, (v_inv->>'total_tyiyn')::bigint, 'test refund', null, v_owner);
    select * into v_sub from public.business_subscriptions where biz_id = v_biz_id;
    if v_sub.status <> 'active' or v_sub.plan_code <> 'studio' or abs(extract(epoch from v_sub.current_period_end - v_end)) > 1 then
        raise exception '[TEST 8] Текущий оплаченный период должен остаться до %, получили % % %', v_end, v_sub.status, v_sub.plan_code, v_sub.current_period_end;
    end if;
    raise notice '[TEST 8] Готово';
end $$;

-----------------------------
-- 9. Мастер открывает смену только рядом с филиалом (20261208090000)
-----------------------------

do $$
declare
    v_owner uuid := gen_random_uuid();
    v_master uuid := gen_random_uuid();
    v_biz_id uuid;
    v_branch_id uuid;
    v_staff_id uuid;
    v_result jsonb;
begin
    raise notice '[TEST 9] Старт: смена открывается только рядом с филиалом';
    insert into auth.users (id, email) values (v_owner, 'owner-' || v_owner || '@kezek.test'), (v_master, 'master-' || v_master || '@kezek.test');
    insert into public.businesses (name, slug, is_approved, owner_id, tz)
    values ('TEST_BIZ_SHIFT_NEAR', 'test-biz-shift-near', true, v_owner, 'Asia/Bishkek') returning id into v_biz_id;
    insert into public.branches (biz_id, name, is_active, coords)
    values (v_biz_id, 'Филиал', true, st_setsrid(st_makepoint(72.7985, 40.5283), 4326)::geography) returning id into v_branch_id;
    insert into public.staff (biz_id, branch_id, full_name, is_active, user_id)
    values (v_biz_id, v_branch_id, 'Мастер', true, v_master) returning id into v_staff_id;

    perform set_config('request.jwt.claims', json_build_object('sub', v_master, 'role', 'authenticated')::text, true);
    set local role authenticated;
    begin
        perform public.open_staff_shift_safe(v_staff_id, v_biz_id, v_branch_id, null, now(), null, 0, 40.60, 72.80, 20);
        raise exception '[TEST 9] За 8 км смену открыть нельзя';
    exception when others then
        if sqlerrm not like 'SHIFT_TOO_FAR:%:300' then raise; end if;
    end;
    begin
        perform public.open_staff_shift_safe(v_staff_id, v_biz_id, v_branch_id, null, now());
        raise exception '[TEST 9] Без геопозиции смену открыть нельзя';
    exception when others then
        if sqlerrm <> 'SHIFT_LOCATION_REQUIRED' then raise; end if;
    end;
    begin
        insert into public.staff_shifts (staff_id, biz_id, branch_id, shift_date, status, opened_at)
        values (v_staff_id, v_biz_id, v_branch_id, current_date, 'open', now());
        raise exception '[TEST 9] Прямая запись смены мастером запрещена';
    exception when others then
        if sqlerrm <> 'SHIFT_COMMAND_REQUIRED' then raise; end if;
    end;
    v_result := public.open_staff_shift_safe(v_staff_id, v_biz_id, v_branch_id, null, now(), null, 0, 40.5290, 72.7990, 30);
    if v_result ->> 'action' <> 'created' then
        raise exception '[TEST 9] Рядом с филиалом смена открывается, получили %', v_result;
    end if;
    reset role;
    raise notice '[TEST 9] Готово';
end $$;

-----------------------------
-- 10. Свободное время для главной и страницы салона = слоты шага «Время» (20261222090000, пакет S1)
-----------------------------

do $$
declare
    v_biz_id uuid;
    v_branch_id uuid;
    v_master_a uuid;
    v_master_b uuid;
    v_haircut uuid;
    v_coloring uuid;
    v_manicure uuid;
    v_today date := (now() at time zone 'Asia/Bishkek')::date;
    v_day date := (now() at time zone 'Asia/Bishkek')::date + 1;
    v_closed date := (now() at time zone 'Asia/Bishkek')::date + 2;
    v_full date := (now() at time zone 'Asia/Bishkek')::date + 3;
    v_case record;
    v_check_day date;
    v_cursor jsonb;
    v_page jsonb;
    v_expected timestamptz[];
    v_actual timestamptz[];
    v_count integer;
begin
    raise notice '[TEST 10] Старт: get_public_branch_starts_v1 совпадает с get_free_slots_page_v1';
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    -- Tariffs off: no master is hidden (scenario 7 covers the hidden ones; both functions share the rule).
    update public.billing_settings set launched_at = null;

    insert into public.businesses (name, slug, is_approved, tz)
    values ('TEST_BIZ_AVAILABILITY', 'test-biz-availability', true, 'Asia/Bishkek') returning id into v_biz_id;
    insert into public.branches (biz_id, name, is_active) values (v_biz_id, 'Филиал', true) returning id into v_branch_id;
    -- Branch hours 09:00–20:00 every day (the strip window); v_closed is a day off for both masters.
    insert into public.branch_working_hours (biz_id, branch_id, day_of_week, intervals, breaks)
    select v_biz_id, v_branch_id, d, '[{"start":"09:00","end":"20:00"}]'::jsonb, '[]'::jsonb
      from generate_series(0, 6) d;

    insert into public.staff (biz_id, branch_id, full_name, is_active) values (v_biz_id, v_branch_id, 'Мастер А', true) returning id into v_master_a;
    insert into public.staff (biz_id, branch_id, full_name, is_active) values (v_biz_id, v_branch_id, 'Мастер Б', true) returning id into v_master_b;
    insert into public.staff_branch_assignments (biz_id, staff_id, branch_id, valid_from)
    values (v_biz_id, v_master_a, v_branch_id, v_today - 30), (v_biz_id, v_master_b, v_branch_id, v_today - 30);
    -- A works 09:00–18:00 with a break 13:00–14:00, B 10:00–20:00, every day.
    insert into public.staff_schedule_versions (staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by)
    select v.staff_id, v_biz_id, v_branch_id, 'week', v_today - 30, jsonb_object_agg(d::text, v.plan), 1, private.day_off_system_actor()
      from (values (v_master_a, '{"intervals":[{"start":"09:00","end":"18:00"}],"breaks":[{"start":"13:00","end":"14:00"}]}'::jsonb),
                   (v_master_b, '{"intervals":[{"start":"10:00","end":"20:00"}],"breaks":[]}'::jsonb)) v(staff_id, plan), generate_series(1, 7) d
     group by v.staff_id;

    insert into public.services (biz_id, branch_id, name_ru, duration_min, price_from, price_to, active, specialty_id)
    values (v_biz_id, v_branch_id, 'Стрижка', 30, 500, 500, true, (select id from public.specialties where slug = 'hair'))
    returning id into v_haircut;
    insert into public.services (biz_id, branch_id, name_ru, duration_min, price_from, price_to, active, specialty_id)
    values (v_biz_id, v_branch_id, 'Окрашивание', 60, 1500, 1500, true, (select id from public.specialties where slug = 'hair'))
    returning id into v_coloring;
    insert into public.services (biz_id, branch_id, name_ru, duration_min, price_from, price_to, active, specialty_id)
    values (v_biz_id, v_branch_id, 'Маникюр', 45, 800, 800, true, (select id from public.specialties where slug = 'nails'))
    returning id into v_manicure;
    -- A does haircut and coloring, B haircut and manicure.
    insert into public.service_staff (service_id, staff_id, is_active)
    values (v_haircut, v_master_a, true), (v_coloring, v_master_a, true), (v_haircut, v_master_b, true), (v_manicure, v_master_b, true);

    -- Bookings on v_day: A 10:00–11:00, B 15:00–16:00; on v_full B is booked all day and A is away.
    insert into public.bookings (biz_id, branch_id, service_id, staff_id, start_at, end_at, status, client_name)
    values
        (v_biz_id, v_branch_id, v_coloring, v_master_a, (v_day + time '10:00') at time zone 'Asia/Bishkek', (v_day + time '11:00') at time zone 'Asia/Bishkek', 'confirmed', 'Тест'),
        (v_biz_id, v_branch_id, v_manicure, v_master_b, (v_day + time '15:00') at time zone 'Asia/Bishkek', (v_day + time '16:00') at time zone 'Asia/Bishkek', 'confirmed', 'Тест'),
        (v_biz_id, v_branch_id, v_manicure, v_master_b, (v_full + time '10:00') at time zone 'Asia/Bishkek', (v_full + time '20:00') at time zone 'Asia/Bishkek', 'confirmed', 'Тест');
    insert into public.staff_time_off (biz_id, staff_id, date_from, date_to)
    values (v_biz_id, v_master_a, v_full, v_full), (v_biz_id, v_master_a, v_closed, v_closed), (v_biz_id, v_master_b, v_closed, v_closed);

    -- As an anonymous visitor, like the API and the website's time step.
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    set local role anon;

    for v_case in
        select * from (values
            ('a: one service', array[v_haircut], null::uuid[], null::text, null::integer, v_haircut),
            ('b: two services', array[v_haircut, v_coloring], array[v_haircut, v_coloring], null, 90, null),
            ('c: specialty hair = shortest hair service', null, null, 'hair', null, v_haircut),
            ('c: specialty nails', null, null, 'nails', null, v_manicure)
        ) as c(label, service_ids, page_ids, specialty, duration, page_service)
    loop
        foreach v_check_day in array array[v_today, v_day] loop
            -- Every page of the time step's «Любой мастер» reader, after the 30-minute lead filter.
            v_expected := '{}';
            v_cursor := null;
            loop
                v_page := public.get_free_slots_page_v1(v_biz_id, v_branch_id, v_check_day, v_case.page_service,
                    v_case.duration, null, v_cursor, 100, v_case.page_ids);
                v_expected := v_expected || coalesce((
                    select array_agg((s ->> 'start_at')::timestamptz)
                      from jsonb_array_elements(v_page -> 'slots') s
                     where (s ->> 'branch_id')::uuid = v_branch_id
                       and (s ->> 'start_at')::timestamptz > now() + interval '30 minutes'), '{}');
                v_cursor := v_page -> 'next_cursor';
                exit when v_cursor is null or jsonb_typeof(v_cursor) = 'null';
            end loop;
            select coalesce(array_agg(distinct x order by x), '{}') into v_expected from unnest(v_expected) x;
            select coalesce(array_agg(distinct r.start_at order by r.start_at), '{}') into v_actual
              from public.get_public_branch_starts_v1(v_branch_id, v_check_day, 1, v_case.service_ids, v_case.specialty) r
             where r.start_at is not null;
            if v_actual is distinct from v_expected then
                raise exception '[TEST 10] % on %: starts differ, page % vs public %', v_case.label, v_check_day, v_expected, v_actual;
            end if;
            -- 20261231720000: what the site reads for the days and for today: the same starts, each once.
            select coalesce(array_agg(r.start_at order by r.start_at), '{}') into v_actual
              from public.get_public_branch_times_v1(v_branch_id, v_check_day, 1, v_case.service_ids, v_case.specialty) r
             where r.start_at is not null;
            if v_actual is distinct from v_expected then
                raise exception '[TEST 10] % on %: starts differ, page % vs times %', v_case.label, v_check_day, v_expected, v_actual;
            end if;
            -- 20261231710000: the time step of today, every start once.
            if v_case.service_ids is not null then
                select coalesce(array_agg(r.start_at order by r.start_at), '{}') into v_actual
                  from public.get_free_slots_any_master_v1(v_biz_id, v_branch_id, v_check_day, v_case.service_ids) r;
                if v_actual is distinct from v_expected then
                    raise exception '[TEST 10] % on %: starts differ, page % vs any master %', v_case.label, v_check_day, v_expected, v_actual;
                end if;
            end if;
            if v_check_day = v_day and cardinality(v_actual) = 0 then
                raise exception '[TEST 10] % on %: expected free starts', v_case.label, v_check_day;
            end if;
        end loop;
    end loop;

    -- A's break and booking are not free for the haircut; B's 10:00 is.
    select count(*) into v_count from public.get_public_branch_starts_v1(v_branch_id, v_day, 1, array[v_haircut]) r
     where r.staff_id = v_master_a and r.start_at in ((v_day + time '10:00') at time zone 'Asia/Bishkek', (v_day + time '13:30') at time zone 'Asia/Bishkek');
    if v_count <> 0 then raise exception '[TEST 10] A busy at 10:00 and on a break at 13:30'; end if;

    -- Nobody works: no row at all; full day: only the (day, null, null) row.
    select count(*) into v_count from public.get_public_branch_starts_v1(v_branch_id, v_closed, 1) r;
    if v_count <> 0 then raise exception '[TEST 10] closed day must have no rows, got %', v_count; end if;
    select count(*) into v_count from public.get_public_branch_starts_v1(v_branch_id, v_full, 1, array[v_manicure]) r;
    if v_count <> 1 then raise exception '[TEST 10] full day must have only the marker row, got %', v_count; end if;
    select count(*) into v_count from public.get_public_branch_times_v1(v_branch_id, v_full, 1, array[v_manicure]) r where r.start_at is null;
    if v_count <> 1 then raise exception '[TEST 10] a full day must keep its marker, got %', v_count; end if;

    -- Nearest lookahead from the closed day stops at the next day that has a start.
    select count(distinct r.day) into v_count
      from public.get_public_branch_starts_v1(v_branch_id, v_closed, 14, array[v_haircut], null, null, null, true) r
     where r.start_at is not null;
    if v_count <> 1 then raise exception '[TEST 10] stop_at_first returns one day of starts, got %', v_count; end if;

    -- One master filter and wrong input.
    select count(*) into v_count from public.get_public_branch_starts_v1(v_branch_id, v_day, 1, null, null, null, v_master_b) r
     where r.staff_id is distinct from v_master_b and r.start_at is not null;
    if v_count <> 0 then raise exception '[TEST 10] staff filter leaks other masters'; end if;
    begin
        perform public.get_public_branch_starts_v1(v_branch_id, v_day, 15);
        raise exception '[TEST 10] 15 days must be refused';
    exception when others then
        if sqlerrm <> 'INVALID_AVAILABILITY_INPUT' then raise; end if;
    end;
    begin
        perform public.get_public_branch_starts_v1(v_branch_id, v_day, 1, null, 'no_such_specialty');
        raise exception '[TEST 10] unknown specialty must be refused';
    exception when others then
        if sqlerrm <> 'INVALID_AVAILABILITY_INPUT' then raise; end if;
    end;
    begin
        perform public.get_public_branch_starts_v1(gen_random_uuid(), v_day, 1);
        raise exception '[TEST 10] unknown branch must be refused';
    exception when others then
        if sqlerrm <> 'INVALID_AVAILABILITY_INPUT' then raise; end if;
    end;
    reset role;

    -- 20261231720000: a branch with sixteen masters. The day is open when only the last of them is free, and every time comes once.
    insert into public.staff (biz_id, branch_id, full_name, is_active)
    select v_biz_id, v_branch_id, 'Мастер ' || n, true from generate_series(1, 14) n;
    insert into public.staff_branch_assignments (biz_id, staff_id, branch_id, valid_from)
    select v_biz_id, st.id, v_branch_id, v_today - 30 from public.staff st where st.biz_id = v_biz_id and st.id not in (v_master_a, v_master_b);
    insert into public.staff_schedule_versions (staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by)
    select st.id, v_biz_id, v_branch_id, 'week', v_today - 30,
           (select jsonb_object_agg(d::text, '{"intervals":[{"start":"09:00","end":"20:00"}],"breaks":[]}'::jsonb) from generate_series(1, 7) d),
           1, private.day_off_system_actor()
      from public.staff st where st.biz_id = v_biz_id and st.id not in (v_master_a, v_master_b);
    insert into public.service_staff (service_id, staff_id, is_active)
    select v_manicure, st.id, true from public.staff st where st.biz_id = v_biz_id and st.id not in (v_master_a, v_master_b);
    insert into public.bookings (biz_id, branch_id, service_id, staff_id, start_at, end_at, status, client_name)
    select v_biz_id, v_branch_id, v_manicure, st.id, (v_full + time '09:00') at time zone 'Asia/Bishkek', (v_full + time '20:00') at time zone 'Asia/Bishkek', 'confirmed', 'Тест'
      from public.staff st
     where st.biz_id = v_biz_id and st.id not in (v_master_a, v_master_b)
       and st.id <> (select x.id from public.staff x where x.biz_id = v_biz_id and x.id not in (v_master_a, v_master_b) order by x.id desc limit 1);
    set local role anon;
    select count(r.start_at) into v_count from public.get_public_branch_times_v1(v_branch_id, v_full, 1, array[v_manicure]) r;
    if v_count = 0 then raise exception '[TEST 10] the day is open while the last master is free'; end if;
    select count(*) - count(distinct (r.day, r.start_at)) into v_count
      from public.get_public_branch_times_v1(v_branch_id, v_day, 4, array[v_manicure]) r;
    if v_count <> 0 then raise exception '[TEST 10] a time comes once however many masters are free, % too many', v_count; end if;
    select max(x.n) into v_count
      from (select count(*) as n from public.get_public_branch_times_v1(v_branch_id, v_today, 14, array[v_manicure]) r group by r.day) x;
    if v_count > 97 then raise exception '[TEST 10] a day is at most 97 rows, got %', v_count; end if;
    reset role;
    raise notice '[TEST 10] Готово';
end $$;

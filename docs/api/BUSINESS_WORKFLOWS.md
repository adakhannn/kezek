# API бизнес-процессов, расписаний и пакетов

Статус: справочник реализации; статическая сверка **1 ноября 2026**. Ответственная роль: разработчик API бизнес-кабинета. Здесь описаны 78 METHOD/path, дополняющие [STAFF_AND_FINANCE](STAFF_AND_FINANCE.md), [BOOKING_AND_CATALOG](BOOKING_AND_CATALOG.md) и [AUTH_AND_INTEGRATIONS](AUTH_AND_INTEGRATIONS.md). Полный список явных route exports — [ROUTE_CATALOG](ROUTE_CATALOG.md); вход в документацию — [API-карта](../../API_DOCUMENTATION.md).

Сверены файлы route, вызываемые HTTP/helpers/services и схемы. SQL приведён как определение в репозитории; его применение на сервере не проверено. Первичная сверка 1 ноября не запускала приложение/DB/тесты. Для обновлённого ниже Close 10 ноября выполнены локальные API-тесты и изолированные SQL-регрессии на синтетических данных; live/deployment не проверялись. Это не runtime-верификация окружения и не закрытие [инженерных рисков](../ENGINEERING_FINDINGS.md). WEB-кампания остаётся закрытой, автоматизация PAUSED; границы работы — [handoff](../WEB_AGENT_HANDOFF.md).

## Содержание

- [Общие соглашения](#общие-соглашения)
- [Контекст бизнеса и данные кабинета](#контекст-бизнеса-и-данные-кабинета)
- [Тариф и оплата](#тариф-и-оплата)
- [Дополнительные финансы и роли сотрудников](#дополнительные-финансы-и-роли-сотрудников)
- [Расписания и отсутствия](#расписания-и-отсутствия)
- [Планы и клиентские пакеты визитов](#планы-и-клиентские-пакеты-визитов)
- [Заявки на бизнес и роли](#заявки-на-бизнес-и-роли)
- [Обработка заявок и администраторы филиала](#обработка-заявок-и-администраторы-филиала)
- [Живая очередь: ресепшен](#живая-очередь-ресепшен)
- [Выходные мастеров](#выходные-мастеров)
- [Закупки](#закупки)
- [Избранное: счётчик для владельца](#избранное-счётчик-для-владельца)
- [Напоминания о повторном визите](#напоминания-о-повторном-визите)

## Общие соглашения

`data: …` означает HTTP 200 с обёрткой `ok: true, data: …`; «только ok» — `{"ok":true}`. Стандартная ошибка имеет `ok: false`, `error`, необязательные `message`/`details`. Маршруты заявок и `/dashboard/api` часто возвращают **плоские** ответы с `items`, `id`, `message` или `code`; они отмечены отдельно, нельзя автоматически добавлять `data`.

Manager direct — [getBizContextForManagers](../../apps/web/src/lib/authBiz.ts), использующий cookie-сессию и resolver текущего бизнеса. Manager wrapper — [withManagerContext](../../apps/web/src/lib/withManagerContext.ts), явно отображающий отсутствие сессии в 401, прочие `BizAccessError` в 403. Manager + staff дополнительно проверяет UUID пути и принадлежность staff бизнесу ([helper](../../apps/web/src/lib/withManagerAndStaffContext.ts)); отсутствие/ошибка чтения/несовпадение дают 404. Staff cookie — одна активная карточка staff пользователя из [staffRoleSync](../../apps/web/src/lib/staffRoleSync.ts): из заголовка `X-Kezek-Staff-Id`, иначе запомненная (`POST /api/me/current-staff`), иначе единственная; у мастера нескольких бизнесов без выбора — 400 `STAFF_SELECTION_REQUIRED` (ARCH-02, подробно — [STAFF_AND_FINANCE](STAFF_AND_FINANCE.md)). Контекст только читает карточки: роль staff в бизнесе карточки выдаёт триггер `staff_ensure_staff_role` при привязке и активации карточки (ARCH-10); в одном серверном рендере layout и страница используют один разрешённый контекст. Bearer-авторизацию эти контексты сами по себе не обещают; исключение finance stats описано в связанном контракте.

Таблицы ошибок перечисляют явные ветки. У маршрутов с `withErrorHandler` к ним добавляется классификация исключений по тексту из [apiErrorHandler](../../apps/web/src/lib/apiErrorHandler.ts): например, `UNAUTHORIZED` → 401, неизвестное исключение → 500. Ошибки доступа классифицируются по коду (ARCH-05): `NO_BIZ_ACCESS` → 403, `SERVICE_UNAVAILABLE` → 503; известные коды БД — 403/409/400 без текста БД. Где внешней обёртки/catch нет, формат неожиданной framework-ошибки не установлен.

Limiter normal/critical означает вызванный preset; read и publicRead — чтения, которые сервер считает у себя в памяти. С 2026-11-10 wrapper требует стабильный routeId и разделяет HTTP methods; keyPrefix задаёт дополнительный bounded sub-action. Превышение —429, production missing/error Redis или неподтверждённый trusted ingress —503 до handler. [RATE_LIMITING](../../RATE_LIMITING.md) описывает точные scopes и ограничения; «нет в route/helper» не обещает отсутствие внешнего limiter.

## Контекст бизнеса и данные кабинета

### GET `/api/me/current-business`

<!-- api-contract: GET /api/me/current-business -->

| Часть | Контракт |
| --- | --- |
| Доступ/вход | Cookie user через `auth.getUser`; query/body не читаются; limiter отсутствует |
| Успех | `data: { currentBizId, businesses }`; businesses — `{ id, name, city, slug }`, city всегда null |
| Ошибки | 401 auth без user; 500 internal, если не прочитался текущий выбор, список бизнесов или ролей (ARCH-06: частичный список больше не отдаётся как 200); прочие исключения — общая обёртка |
| Ограничения | Список объединяет бизнесы с owner_id пользователя и с его ролью owner. Отдельного super_admin-допуска здесь нет. Выбранный currentBizId отдельно не подтверждается списком |

Записи не изменяются. Используется service client с fallback на пользовательский. Источники: [route](../../apps/web/src/app/api/me/current-business/route.ts), [HTTP](../../apps/web/src/lib/currentBusinessHttpService.ts), [getCurrentBusinessState](../../apps/web/src/lib/currentBusinessService.ts).

### POST `/api/me/current-business`

<!-- api-contract: POST /api/me/current-business -->

| Часть | Контракт |
| --- | --- |
| Доступ/вход | Cookie user; JSON `bizId` — непустая строка после trim. Отдельной UUID-schema нет |
| Limiter | normal, keyPrefix `api/me/current-business`, без числового override |
| Успех | Только ok; upsert `user_current_business` по user_id |
| Ошибки | 401 auth; 400 validation при пустом bizId; 404 not_found, если бизнеса нет; 403 forbidden без owner_id либо роли owner; 500 internal при ошибке чтения бизнеса или ролей и при ошибке upsert |
| Ограничения | Некорректный JSON превращается в `{}` и даёт отсутствие bizId. Внешний catch маршрута также преобразует любое брошенное исключение helper в 400 `Invalid JSON body`, даже если причина иная |

Не выдаёт новую роль, только выбирает разрешённый бизнес. Правило доступа одно с кабинетом владельца ([managerAccessToBusiness](../../apps/web/src/lib/businessManagerAccess.ts), ARCH-06): бизнес, выбранный владельцем без строки роли, кабинет больше не отклоняет, а сбой чтения при разрешении кабинета даёт 503, а не тихое переключение на другой бизнес. Источники: [route](../../apps/web/src/app/api/me/current-business/route.ts), [HTTP](../../apps/web/src/lib/currentBusinessHttpService.ts), [setCurrentBusinessState](../../apps/web/src/lib/currentBusinessService.ts).

### POST `/api/me/current-staff`

<!-- api-contract: POST /api/me/current-staff -->

| Часть | Контракт |
| --- | --- |
| Доступ/вход | Cookie user; JSON `staffId` — UUID одной из активных карточек staff пользователя |
| Limiter | normal, keyPrefix `api/me/current-staff`, без числового override |
| Успех | Только ok; cookie `kezek_staff_id` (HttpOnly, SameSite=Lax, Secure в production, год) запоминает выбранную карточку веб-кабинета сотрудника |
| Ошибки | 401 auth; 400 validation при некорректном id; 403 forbidden, `details.code = NO_STAFF_ACCESS`, если карточка не активная карточка пользователя; 500 при сбое чтения карточек |
| Ограничения | Cookie — только предпочтение: каждый staff-запрос заново проверяет карточку. Выход очищает cookie. Mobile хранит выбор у себя и отправляет заголовок `X-Kezek-Staff-Id` |

Нужен мастеру нескольких бизнесов (ARCH-02): экран выбора и переключатель кабинета сотрудника. Записи в БД не изменяются. Источники: [route](../../apps/web/src/app/api/me/current-staff/route.ts), [HTTP](../../apps/web/src/lib/currentStaffHttpService.ts), [staffRoleSync](../../apps/web/src/lib/staffRoleSync.ts).

### GET `/api/me/roles`

<!-- api-contract: GET /api/me/roles -->

| Часть | Контракт |
| --- | --- |
| Доступ/вход | Bearer приложения или cookie-сессия; query/body нет; limiter отсутствует |
| Успех | `data: { isBusinessManager, isStaff, isSuperAdmin }`: владеет бизнесом или совладелец (то же правило, что у кабинета); есть активная карточка сотрудника; супер-админ платформы |
| Ошибки | 401 auth; 503 service_unavailable, если не прочиталась хотя бы одна роль: неполный ответ не отдаётся |

По ролям приложение решает, какие вкладки показать (аудит M8). Источники: [route](../../apps/web/src/app/api/me/roles/route.ts), [HTTP](../../apps/web/src/lib/myRolesHttpService.ts), [readViewerAccount](../../apps/web/src/lib/viewerAccount.ts): один вопрос к базе, `viewer_account()`, вместе с проверкой токена (W-006).

### GET `/api/dashboard/branches/list`

<!-- api-contract: GET /api/dashboard/branches/list -->

| Часть | Контракт |
| --- | --- |
| Доступ/вход | Manager wrapper; query не читается; limiter отсутствует |
| Успех | `data` — массив `{ id: string, name: string }` активных филиалов бизнеса, сортировка name |
| Ошибки/ограничения | 401/403 контекста; 500 server без текста БД (он только в серверном логе, ENG-47). Нет пагинации, поэтому массив не гарантирует полноту при серверном ограничении строк |

Источники: [route](../../apps/web/src/app/api/dashboard/branches/list/route.ts), [HTTP](../../apps/web/src/lib/dashboardBranchesListHttpService.ts), [service](../../apps/web/src/lib/dashboardBranchesListService.ts).

### Чтения кабинета для мобильного приложения (услуги, филиалы, настройки)

Пять GET отдают JSON тех же страниц `/dashboard/services`, `/dashboard/branches` и `/dashboard/settings` для экранов управления в приложении (запросы с `Authorization: Bearer`, см. [supabaseHelpers](../../apps/web/src/lib/supabaseHelpers.ts)). Все — Manager direct, без limiter, текущий бизнес пользователя; приложение сначала вызывает `POST /api/me/current-business`. Записи не меняются. Сбой чтения — 500 `server` (FE-08: ошибка, а не пустой список). Источники: [routes](../../apps/web/src/app/api/dashboard/services/route.ts), [HTTP](../../apps/web/src/lib/dashboardCatalogReadHttpService.ts), [service](../../apps/web/src/lib/dashboardCatalogReadService.ts); [тест](../../apps/web/src/__tests__/lib/dashboardCatalogReadService.test.ts). Сверка по исходникам и локальным тестам 26 ноября 2026; на сервере не запускалось.

#### GET `/api/dashboard/services`

<!-- api-contract: GET /api/dashboard/services -->

| Часть | Контракт |
| --- | --- |
| Вход | Необязательный query `branch` — id филиала: в группы попадают только его копии |
| Успех | `data: { services, branches, bizName, bizCity, businessAudience }`; `services` — копии услуги, сгруппированные по `name_ru` функцией `groupServicesForManagement` (та же, что у страницы): `{ name_ru, name_ky, name_en, duration_min, price_from, price_to, active, branch_ids, audience, specialty, first_id }` (`specialty` — slug специальности для рейтинга мастеров или `null`, [RATINGS_V2](../RATINGS_V2.md)) (`audience` — собственное значение услуги `women`/`men`/`all`; `businessAudience` — аудитория салона: когда она не `all`, форма услуги не спрашивает «Для кого услуга», [AUDIENCE_SPLIT](../AUDIENCE_SPLIT.md)); полностью скрытые услуги остаются, скрытая копия активной услуги — нет. `branches` — активные филиалы `{ id, name }` |
| Ошибки | 401/403 контекста; 500 при сбое чтения филиалов или услуг |

#### GET `/api/dashboard/services/[id]`

<!-- api-contract: GET /api/dashboard/services/[id] -->

| Часть | Контракт |
| --- | --- |
| Вход | `id` услуги текущего бизнеса |
| Успех | `data: { service, branches, serviceBranchIds, businessAudience }`: поля услуги для формы (с `audience`: `women`/`men`/`all` и `specialty`: slug или `null`; при `RETURN_REMINDERS_ENABLED` ещё `return_reminder: { mode, days }` — [напоминания](#напоминания-о-повторном-визите)), активные филиалы, филиалы копий с той же видимостью (как страница редактирования) и аудитория салона |
| Ошибки | 401/403; 404 `not_found`, если услуги нет в текущем бизнесе; 500 при сбое чтения. Service-role чтение только с фильтром `biz_id` |

#### GET `/api/dashboard/branches`

<!-- api-contract: GET /api/dashboard/branches -->

| Часть | Контракт |
| --- | --- |
| Успех | `data: { branches, branchLimit, isSuperAdmin, canManageBranches, canCreateBranch, businessSlug, businessName, businessContacts }`; `branches` — все филиалы `{ id, name, address, is_active }`. `canManageBranches` — суперадмин или `owner_id` бизнеса (правило `/dashboard/branches/new` и `POST /api/branches/create`); `canCreateBranch` дополнительно требует число филиалов меньше `branch_limit` (по умолчанию 1). `businessContacts` — четыре публичных контакта бизнеса для наследования в форме филиала |
| Ошибки | 401/403; 500 при сбое чтения филиалов |

#### GET `/api/dashboard/branches/[branchId]`

<!-- api-contract: GET /api/dashboard/branches/[branchId] -->

| Часть | Контракт |
| --- | --- |
| Вход | `branchId` — UUID филиала текущего бизнеса (иначе 400) |
| Успех | `data: { branch, schedule, ratingWeights, workIndexOpen, isSuperAdmin, bizSlug, bizName, businessContacts }`: поля формы филиала с `rating_score` (внутренний индекс работы), `city` (`osh`/`bishkek`/`other`/`null`, город для рейтинга мастеров) и `inherit_business_contacts` (null → true), расписание `branch_working_hours` `{ day_of_week, intervals, breaks }`, веса активного `rating_global_config` или null; `workIndexOpen` (аудит P2) — у бизнеса есть активный филиал в городе, где открыт рейтинг ([rankingsOpen](../../apps/web/src/lib/rankings/rankingsOpen.ts): не меньше 10 одобренных бизнесов с отзывами); `false` — блок «Индекс работы» не показывается |
| Ошибки | 401/403; 404 `not_found`, если филиала или бизнеса нет; 500 при сбое чтения филиала, бизнеса или расписания (непрочитанное расписание не выдаётся за «закрыто») |

#### GET `/api/branches/closures`

<!-- api-contract: GET /api/branches/closures -->

| Часть | Контракт |
| --- | --- |
| Доступ | Владелец и admin бизнеса через [getBizContextForManagers](../../apps/web/src/lib/authBiz.ts) (cookie или Bearer); бизнес берётся из контекста, не из запроса. Право ещё раз проверяет база (`schedule_actor_can_manage`) |
| Успех | `data: { available, today, items }`: текущие и будущие закрытия `{ id, branchId, branchName, from, to, note }`, даты включительно в поясе бизнеса. `available: false`, `today: null` — база ещё без миграции 20261231310000, раздел не показывается |
| Ошибки | 401 `auth`; 403 `forbidden`; 500 |

#### POST `/api/branches/closures`

<!-- api-contract: POST /api/branches/closures -->

| Часть | Контракт |
| --- | --- |
| Тело | `{ branchIds, from, to, note?, closeWithBookings? }`: `branchIds` — до 200 UUID или `"all"` (все активные филиалы); `from`/`to` — YYYY-MM-DD, `from` не раньше сегодня; `note` — до 240 знаков, её видят клиенты |
| Успех | `data: { ids, openBookings }`: добавленные закрытия (только ещё открытые дни) и сколько записей осталось [решить](BOOKING_AND_CATALOG.md#get-apibookingsto-decide) |
| Ошибки | 400 `invalid`; 401; 403; 409 `conflict` — есть записи, [со списком](#отказ-графика-из-за-записей), повтор с `closeWithBookings: true` закрывает и оставляет их; 409 `already_closed` — все дни уже закрыты; 503 — выключено или база без миграции; 500 |
| Эффекты | Только `branch_closures`. Графики, записи и сообщения клиентам не меняются |

#### PATCH `/api/branches/closures`

<!-- api-contract: PATCH /api/branches/closures -->

| Часть | Контракт |
| --- | --- |
| Тело | `{ ids }` — до 200 закрытий этого бизнеса |
| Успех | `data: { opened }`. Будущее закрытие снимается целиком, начавшееся — с сегодняшнего дня |
| Ошибки | 400 `invalid`; 401; 403; 404 `not_found` — нет или уже открыто; 503; 500 |

Источники: [route](../../apps/web/src/app/api/branches/closures/route.ts), [HTTP](../../apps/web/src/lib/scheduling/branchClosuresHttp.ts), [миграция](../../supabase/migrations/20261231310000_branch_closures.sql). Правила — [EXPLICIT_STAFF_SCHEDULES](../EXPLICIT_STAFF_SCHEDULES.md#закрыть-филиал-на-даты).

#### GET `/api/dashboard/contact-settings`

<!-- api-contract: GET /api/dashboard/contact-settings -->

| Часть | Контракт |
| --- | --- |
| Доступ | Как у POST: `is_super_admin` либо owner_id/owner-роль текущего бизнеса, иначе 403 `forbidden` |
| Успех | `data: { contact_phone, contact_whatsapp, contact_email, website_url, tz, description, logo_url, cover_url, shift_open_radius_m, audience, ranking_opt_out, review_requests_enabled, walk_in_queue: { mode, max_waiting, max_wait_min, call_timeout_min, join_radius_m, requires_shift } \| null }`; `walk_in_queue` — живая очередь ([WALK_IN_QUEUE](../WALK_IN_QUEUE.md) §6), `mode` `off` по умолчанию; `null` — настройки очереди не удалось прочитать: экран пишет об ошибке с «Повторить» и не даёт сохранить (старое приложение скрывает блок); `ranking_opt_out` — бизнес не участвует в рейтинге мастеров ([RATINGS_V2](../RATINGS_V2.md)); `review_requests_enabled` — «Просить клиентов оставить отзыв» (по умолчанию `true`, [REVIEW_REQUESTS](../REVIEW_REQUESTS.md)); `audience` — для кого салон: `women`, `men` или `all` ([AUDIENCE_SPLIT](../AUDIENCE_SPLIT.md)); `tz` уже разрешён (`getBusinessTimezone`: пустой/неизвестный → Asia/Bishkek); `description` и `logo_url` — описание и фото салона (пакет 3, 30 ноября 2026), `null`, если их нет; `cover_url` — обложка салона (8 декабря 2026), `null`, если её нет |
| Ошибки | 401/403; 404, если бизнеса нет; 500 при сбое чтения |
### GET `/api/dashboard/overview`

<!-- api-contract: GET /api/dashboard/overview -->

| Часть | Контракт |
| --- | --- |
| Доступ/вход | `getBizContextForManagers` (cookie или Bearer мобильного приложения), текущий бизнес пользователя; query не читается; limiter отсутствует. Заголовок `X-Kezek-Biz-Id` другого бизнеса → 409 `business_mismatch`: приложение называет бизнес, который на экране |
| Успех | `data` — те же показатели, что рисует `/dashboard`: `bookingsToday` (бизнес-день в `businesses.tz`, без отменённых, как в календаре дня), `staffActive`, `servicesActive`, `branchesCount`, `launchChecklist`, `needOnboarding` (= `!launchChecklist.ready`), `hadClients` (26 декабря 2026: у бизнеса была хотя бы одна запись или место в живой очереди; сбой этого чтения — `true`). Пока клиентов не было, главная вместо цифр показывает шаги запуска, а когда записаться уже можно (`launchChecklist.bookable`) — ссылку для клиентов, `canAddSelfAsStaff` (вызывающий — `owner_id` бизнеса и у него нет активной карточки мастера), `staffApplications` (`{ pending }` только владельцу, иначе `null`), `bizName`, `bizCity`, `formattedDate` (ISO момента чтения), `timezone`, `ratingScore`, `ratingConfigScope` (`biz`/`global`/`null`), `ratingWeights`, `workIndexOpen` (аудит P2) — у бизнеса есть активный филиал в городе, где открыт рейтинг ([rankingsOpen](../../apps/web/src/lib/rankings/rankingsOpen.ts): не меньше 10 одобренных бизнесов с отзывами); `false` — блок «Индекс работы» не показывается, `bookingLink` (пакет 3, 30 ноября 2026: публичная ссылка записи `{origin}/b/{slug}`, до 29 декабря 2026 с `/booking` на конце ([почему короче](../SHARE_WITH_CLIENTS.md#ссылки)), origin из `NEXT_PUBLIC_SITE_ORIGIN`, по умолчанию `https://kelchi.kg`; `null`, если у бизнеса нет slug), `inCatalog` (28 декабря 2026: `false` — бизнес открывается только по ссылке, и карточка со ссылкой об этом говорит; [EXAMPLE_PLACE](../EXAMPLE_PLACE.md)), `reviewRequests` — `{ asked, answered, days: 30 }`: «За 30 дней: попросили N, ответили M» (RPC `review_request_stats`: записи, чья просьба об отзыве отправлена за 30 дней, и сколько из них с отзывом; [REVIEW_REQUESTS](../REVIEW_REQUESTS.md)); `null`, если чтение не удалось — это не роняет главную, ошибка уходит в лог; `favoritesTotal` — «В избранном у N клиентов» (RPC `business_favorite_stats`, разные клиенты; [Избранное](#избранное-счётчик-для-владельца)), `null`, если `FAVORITES_ENABLED` выключен или чтение не удалось; `kezekMonth` — «Kelchi в этом месяце» (аудит P18): `{ from, onlineBookings, newClients, reviews }` с 1-го числа месяца в поясе бизнеса ([REPORTS](../analytics/REPORTS.md)); `null`, если чтение не удалось: карточки нет |
| `launchChecklist` | `{ steps, ready, bookable, next, scheduleModel }`. `steps` — семь шагов по порядку: `branch` (есть активный филиал, у каждого активного филиала в `branch_working_hours` хотя бы один день открыт), `services` (активная услуга), `staff` (активный мастер), `serviceStaff` (у каждой активной услуги есть активный мастер в `service_staff`; `missing` — сколько услуг без мастера), `staffSchedule` (у каждого активного мастера есть `staff_schedule_versions` с `kind = 'week'`; `missing` — сколько мастеров без графика), `contacts` (`businesses.contact_phone` или телефон активного филиала), `notifications` (у владельца подтверждённый Telegram с включёнными уведомлениями или push-токен). Шаг: `key`, `done`, `required` (шаги 1–6; телефон обязателен со 2 января 2027, W-024), `missing`, `href` (страница сайта, которая исправляет шаг; якорь открывает нужный блок) и `target` (`screen`: `branchNew`, `branchHours`, `serviceNew`, `service`, `staffNew`, `staffSchedule`, `settings`, `profile`; для конкретной записи ещё `id`, `name`) — по нему приложение открывает свой экран. `ready` — шаги 1–6 выполнены (клиент реально может записаться и позвонить); `bookable` — записать уже есть к кому: есть филиал с часами и услуга, которую делает мастер с графиком. У работающего бизнеса с новым мастером без графика `ready` — `false`, а `bookable` — `true`: от него зависит кнопка «Новая запись» на главной кабинета и во вкладке «Бизнес»; `next` — первый невыполненный обязательный шаг, затем рекомендуемый, иначе `null`. Какие из семи шагов видны, решает общая для сайта и приложения функция [launchPlan](../../packages/shared-client/src/launchSteps.ts): новому салону — три (филиал, услуги, мастера), «кто что делает» и «график» — только если там что-то осталось, рекомендуемые — когда записаться уже можно |
| Ошибки/ограничения | 401/403 контекста; 500 `internal` без сообщения, если любой счётчик или чтение чек-листа не удалось (FE-08: неизвестное не отдаётся нулём). Только чтение. Чек-лист читается service client после проверки владельца и ограничен `biz_id` (часы филиала, графики, профиль и push-токены владельца закрыты RLS для роли admin) |

Страница и маршрут используют один загрузчик, поэтому числа и чек-лист запуска в приложении и на сайте совпадают. Источники: [route](../../apps/web/src/app/api/dashboard/overview/route.ts), [loader](../../apps/web/src/lib/dashboardHomeData.ts), [checklist](../../apps/web/src/lib/launchChecklist.ts), [page](../../apps/web/src/app/dashboard/page.tsx).

### GET `/api/dashboard/reports`

<!-- api-contract: GET /api/dashboard/reports -->

«Отчёты» владельца (с 2026-12-29, [REPORTS](../analytics/REPORTS.md)): сайт `/dashboard/analytics` и экран приложения. Считается на запрос из `bookings`, строк смен и карточек клиентов, в часовом поясе бизнеса, полуоткрытые границы дней, сегодня включительно; снимков и кэша нет.

| Часть | Контракт |
| --- | --- |
| Доступ | Manager wrapper (владелец или админ текущего бизнеса; cookie или Bearer приложения), как касса Finance; SQL `business_reports` (только service role) проверяет актора ещё раз. Мастер — 403; limiter отсутствует |
| Query | `reportsQuerySchema`: `from`, `to` — `YYYY-MM-DD` дни бизнеса включительно, по умолчанию последние 30 дней по сегодня бизнеса (`to` = сегодня, `from` = `to` − 29); не больше 366 дней, `from <= to`; необязательные `branchId`, `staffId` (UUID), `locale` (`ru`/`ky`/`en`, язык названий услуг; по умолчанию язык запроса). Неизвестные ключи отбрасываются |
| Успех | `data`: `{ period: { from, to, today, tz }, filters: { branchId, staffId }, locked, bookings, money, clients, services, staff, load }` — поля и смысл в [REPORTS](../analytics/REPORTS.md#ответ-api). Деньги — числа в сомах, до 2 знаков; доли — 0..1 до 4 знаков или `null` |
| Тарифы | `readPlanAccess`: без `analytics_full` — `money`, `clients`, `services` = `null` и в `locked`; без `branch_analytics` — `staff`, `load` = `null`, `filters` в `locked`, `branchId`/`staffId` игнорируются (`filters` возвращает `null`). До запуска тарифов и если доступ не прочитан — ничего не закрыто (fail open, предупреждение в лог) |
| Ошибки | 400 validation: формат, период длиннее 366 дней или `from > to`, филиал или мастер не этого бизнеса (никогда 500); 401/403 wrapper; 403 «Отчёты доступны владельцу бизнеса.»; 500 «Не удалось построить отчёт. Попробуйте ещё раз.» (текст БД только в логе) |

Источники: [route](../../apps/web/src/app/api/dashboard/reports/route.ts), [HTTP](../../apps/web/src/lib/reports/reportsHttpService.ts), [service](../../apps/web/src/lib/reports/reportsService.ts), [SQL `business_reports`](../../supabase/migrations/20261229100000_business_reports.sql), [изолированный тест](../../scripts/test-business-reports-isolated.cjs).

### GET `/api/dashboard/sections`

<!-- api-contract: GET /api/dashboard/sections -->

Экран «Настройки → Разделы» ([BUSINESS_SECTIONS](../BUSINESS_SECTIONS.md)): разделы, которые можно скрыть, и функции со своим переключателем.

| Поле | Значение |
| --- | --- |
| Доступ | `getBizContextForManagers`, затем только владелец или платформенный админ (остальным 403 `forbidden`). Заголовок `X-Kezek-Biz-Id` другого бизнеса → 409 `business_mismatch`. Limiter `normal` |
| Успех | 200 `{ ok: true, sections, features, supplies_pending, obligations, finance }`. `sections` — `[{ key: supplies \| visit_packages \| gift_certificates \| promotions \| assistant \| reports \| finance, state: on \| closing \| off }]`; `closing` бывает у `visit_packages` и `gift_certificates`: выключен, но у клиентов есть неиспользованные визиты или деньги на сертификатах (`obligations.certificates`, `certificates_left`); раздела, которого нет в развёртывании, в списке нет. `features` — `[{ key, on, block? }]`, у `walk_in_queue` вместо `on` — `mode: off \| staff \| clients`; `block` — `not_connected` или `not_in_plan` (включить нельзя). Недоступная или непрочитанная функция не приходит (очередь после сбоя чтения — не «выключена», строки просто нет). `supplies_pending` — сколько пунктов ждёт в списках закупок, `null` — не прочитано. `obligations` — `{ packages, package_clients, package_visits, promotions, promotion_bookings }` (пакеты с визитами, их клиенты и визиты; действующие акции и будущие записи в их филиалах), `null` — не прочитано. `finance` — что мешает выключить «Финансы» и о чём предупредить: `{ open_shifts: [{ staff_id, name, date }], debts: [{ staff_id, name, is_active, amount }], prepaid_packages, prepaid_clients, prepaid_visits, advances: [{ staff_id, name, amount }], unfinished_visits }`; первые три причины — отказ, `advances` (мастер получил больше, чем заработал) и `unfinished_visits` (прошедшие «Подтверждено» за 30 дней) — нет; `null` — не прочитано |
| Ошибки | 401; 403; 409 `business_mismatch`; 429; 503 `service_unavailable` (в том числе миграция не применена) |

### PUT `/api/dashboard/sections`

<!-- api-contract: PUT /api/dashboard/sections -->

| Поле | Значение |
| --- | --- |
| Доступ | Как у GET; SQL `set_business_section` проверяет право ещё раз. Limiter `normal` |
| Тело | `{ section: "supplies" \| "visit_packages" \| "gift_certificates" \| "promotions" \| "assistant" \| "reports" \| "finance", on: boolean }` (strict), иначе 400 `validation` |
| Успех | 200 — то же тело, что у GET, после изменения. Повтор безопасен. Выключение `promotions` останавливает действующие акции; включение их не запускает |
| Ошибки | 400; 401; 403; 409 `business_mismatch` (ничего не меняется); 409 `section_finance_open` — «Финансы» нельзя выключить: открытая смена, долг мастеру, предоплаченный пакет с визитами или сертификат с остатком, `details: { section: "finance", finance }` в форме поля `finance` выше, ничего не меняется; 429; 503 |

Функции из `features` меняются своими маршрутами (`contact-settings`, `client-assistant`, `weekly-digest` и другими), не этим; экран называет им бизнес тем же заголовком `X-Kezek-Biz-Id`, и каждый отвечает 409 `business_mismatch`, если текущим стал другой.

### GET `/api/me/business-sections`

<!-- api-contract: GET /api/me/business-sections -->

Состояние разделов для меню приложения. Бизнес называет сам запрос, текущий бизнес не нужен и не меняется.

| Поле | Значение |
| --- | --- |
| Доступ | Сессия (cookie или Bearer) и место в команде: владелец, админ, админ филиала, мастер, платформенный админ. SQL `business_sections_for_member` |
| Вход | `?bizId=uuid` или `?staffId=uuid` (карточка мастера), иначе 400 `validation` |
| Успех | 200 `{ ok: true, biz_id, can_edit, sections, finance_off_since }`: `finance_off_since` — начало (момент UTC) того дня бизнеса, когда выключили «Финансы»; с него мастер отмечает свои визиты; `null` — включены или не прочитано; `sections` — `{ [раздел]: on \| closing \| off \| locked \| unavailable }` для всех шести разделов; `can_edit` — владелец или платформенный админ |
| Ошибки | 400; 401; 403 `forbidden`; 503. Приложение при любом сбое показывает все разделы |

### GET `/api/me/finance-off-periods`

<!-- api-contract: GET /api/me/finance-off-periods -->

Дни без сумм внутри выбранного периода: их называет каждый экран с деньгами, чтобы ноль не выглядел результатом ([BUSINESS_SECTIONS](../BUSINESS_SECTIONS.md#финансы-выключены)). Бизнес называет сам запрос.

| Поле | Значение |
| --- | --- |
| Доступ | Сессия (cookie или Bearer). SQL `read_finance_off_periods`: владелец или админ бизнеса; мастер — только о себе (`staffId`) |
| Вход | `from`, `to` (`YYYY-MM-DD`, не длиннее 20 лет: «за всё время» мастера спрашивает с 2020 года) и `bizId` или `staffId`; по желанию `branchId` — визиты одного филиала. Иначе 400 `validation` |
| Успех | 200 `{ ok: true, off_now, whole, periods }`: `periods` — `[{ from, to, visits, package_visits, package_amount }]` целыми днями бизнеса, `to: null` — выключено и сейчас; `visits` — завершённые визиты без строки смены, из них `package_visits` на `package_amount` оплачены предоплаченным пакетом; `whole` — весь период без «Финансов» и без денег: нет смен, выплат и продаж пакетов, сделанных в день выключения до него, и возвратов за пакеты. Пустой `periods` — деньги считались всё время |
| Ошибки | 400; 401; 403 `forbidden`; 503. Экран при сбое пишет «Не удалось проверить…», а не «всё считалось» |

Источники: [routes](../../apps/web/src/app/api/dashboard/sections/route.ts), [меню](../../apps/web/src/app/api/me/business-sections/route.ts), [HTTP](../../apps/web/src/lib/sections/sectionsHttpService.ts), [SQL](../../supabase/migrations/20261231180000_business_sections.sql), [SQL пакетов и акций](../../supabase/migrations/20261231210000_sections_packages_promotions.sql), [SQL финансов](../../supabase/migrations/20261231250000_sections_finance.sql), [дни без сумм](../../apps/web/src/app/api/me/finance-off-periods/route.ts), [изолированный тест](../../scripts/test-business-sections-isolated.cjs), [тест финансов](../../scripts/test-sections-finance-db.mjs).

### GET `/api/dashboard/assistant/quota`

<!-- api-contract: GET /api/dashboard/assistant/quota -->

Счётчик вопросов ИИ-помощника «Помощник» (с 2026-12-30, [ASSISTANT](../assistant/ASSISTANT.md)) на текущий календарный месяц бизнеса.

| Часть | Контракт |
| --- | --- |
| Доступ | `getBizContextForManagers` (владелец или админ текущего бизнеса; cookie или Bearer приложения); SQL `assistant_quota(p_biz, p_actor)` (только service role) проверяет роль ещё раз (`finance_can_manage_business`). Мастер — 403; limiter отсутствует. Необязательный заголовок `X-Kezek-Biz-Id` (с 14 декабря 2026, [helper](../../apps/web/src/lib/assistant/requestedBusiness.ts)) — бизнес, открытый на экране клиента: если он не uuid или не совпадает с текущим бизнесом пользователя (сайт или другое устройство переключили его), ответ 409 `business_mismatch` «Открыт другой бизнес. Обновите экран и повторите.» до лимитов, резерва квоты, RPC и вызова модели. Без заголовка — как раньше. Так же у chat, drafts confirm/cancel и `/api/dashboard/client-assistant`; приложение шлёт его всегда |
| Успех | `{ ok: true, enabled, used, quota, plan_code, resets_at, exhausted_reason }`: `enabled` — помощник включён в развёртывании (`ASSISTANT_ENABLED=true`, `CABINET_ASSISTANT_ENABLED=true` и задан `ANTHROPIC_API_KEY`), квота и потолок расходов месяца больше нуля; `exhausted_reason` — `quota` (вопросы кончились), `cost_cap` (достигнут месячный потолок расходов на модель) или `null`; сами суммы расходов наружу не отдаются; `used` — вопросы месяца (`reserved` и `answered`, не `failed`), не больше `quota`; `plan_code` — тариф после запуска тарифов, `null` до запуска; `resets_at` — начало следующего месяца в часовом поясе бизнеса (ISO). Выключено в развёртывании — `enabled: false, used: 0, quota: 0, exhausted_reason: null`, RPC не вызывается Владелец выключил раздел: `enabled: false` и `section_off: true`, квота не читается |
| Ошибки | 401 без входа; 403 нет доступа к бизнесу или SQL `ASSISTANT_FORBIDDEN`; 409 `business_mismatch` (заголовок `X-Kezek-Biz-Id` о другом бизнесе); 503 проверка роли или чтение квоты не удались (никогда «нет доступа») |

### POST `/api/dashboard/assistant/chat`

<!-- api-contract: POST /api/dashboard/assistant/chat -->

Один вопрос «Помощнику»; ответ — поток server-sent events. Модель Anthropic (`ASSISTANT_MODEL`, по умолчанию `claude-opus-5-5`) вызывает только инструменты чтения этого бизнеса ([ASSISTANT](../assistant/ASSISTANT.md#инструменты)) и с v2 может сохранить черновик записи (`propose_booking`) — запись создаёт только человек через `POST …/drafts/[id]/confirm`; бизнес и пользователь берутся из контекста, модель их не передаёт.

| Часть | Контракт |
| --- | --- |
| Доступ | Как у quota. Перед всем остальным — выключатель развёртывания: `ASSISTANT_ENABLED` или `CABINET_ASSISTANT_ENABLED` не `'true'` либо нет `ANTHROPIC_API_KEY` → 503 `assistant_unavailable` (в Sentry не попадает) |
| Тело | `{ messages: [{ role: 'user' \| 'assistant', content }], locale? }`; последний элемент — вопрос (`user`, после trim 1..1000 символов). Сервер берёт не больше 12 предыдущих сообщений, каждое обрезает до 2000 символов, историю начинает с `user`. `locale` (`ru`/`ky`/`en`) — язык ответа, по умолчанию язык запроса. Роль `system` от клиента — 400 |
| Лимиты | 5 вопросов в минуту на пользователя и бизнес (Redis, `checkVerifiedPrincipalRateLimit`) → 429 `assistant_rate_limited`, `details.retryAfter`; limiter недоступен → 503. Месячная квота тарифа (старт 10, студия 100, салон 300, сеть 1000; до запуска тарифов 50; пробный период — меньшее из тарифа и 50): `assistant_reserve_question` резервирует вопрос под advisory lock бизнеса; плюс месячный потолок расходов на модель ($2 / $15 / $40 / $120, до запуска и в пробный период $7; считаются `answered` и `failed`). Исчерпана квота или достигнут потолок → 429 `assistant_quota_exhausted`, `details: { reason, used, quota, plan_code, required_plan }` (`reason` — `quota` или `cost_cap`; `required_plan` — следующий тариф с большей квотой или потолком, у пробного — его тариф, до запуска и на «Сети» — `null`) |
| Успех | 200 `text/event-stream`, `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`. События `event: <name>\ndata: <json>\n\n`: `delta` `{ text }` — кусок ответа (текст шага модели, закончившегося вызовом инструментов, на страницу не уходит: сервер держит текст шага до его конца; при обрыве посреди шага уходит то, что успело прийти, если вызов инструмента ещё не начался); `tool` `{ name }` — помощник читает данные (`get_report`, `list_branches_and_staff`, `get_upcoming_load`, `get_lapsed_clients`, `find_clients`, `list_services`, `find_free_slots`, `propose_booking`; не больше 4 за шаг, 40 000 символов данных на вопрос); `tool_result` `{ name, ok, error? }` — диагностика после каждого показанного `tool`: `ok` и при отказе только код ошибки (`invalid_input`, `client_invalid`, `unknown_client_ref`, …), без значений и подсказок; страница его игнорирует. Каждый отказ инструмента пишет в лог сервера строку `AssistantTools refused <tool> <code> fields=<заполненные ключи>` (только имена ключей, без значений; предупреждение, в Sentry — breadcrumb); `draft` `{ draft_id, expires_at, summary }` — черновик записи для карточки (`summary`: `client { name, new }`, `services [{ name, duration_min }]`, `staff_name`, `branch_name`, `start_at`, `end_at`, `tz`, `price_from`, `price_to`, `currency`; не больше 3 на вопрос), запись ещё не создана; `done` `{ used, quota }` — счётчик после этого вопроса; `error` `{ code, message }` — `assistant_failed` (модель ничего не выдала, вопрос не засчитан) или `assistant_interrupted` (вызов модели уже был, вопрос засчитан). Отказ модели и ответ, упёршийся в границы (6 раундов инструментов, 8192 токена, 150 с без новых инструментов, жёсткий обрыв в 240 с), приходят текстом с пометкой «слишком широкий вопрос» и `done` и засчитываются. Поток, закончившийся без `done`/`error`, клиент показывает как прерванный |
| Учёт | Вопрос закрывается один раз (`assistant_settle_question`) до завершения функции: `answered` (токены, кэш, стоимость в micro-USD, раунды, модель), как только хоть один вызов модели завершился или что-то выдал — в том числе при обрыве клиентом, ошибке или дедлайне; `failed` — ошибка до любого результата модели, `max_tokens` без видимого текста и раундов, исключение до начала потока (квоту не тратит, расход учитывается в потолке). Брошенный резерв через 10 минут становится `failed` при следующем резервировании. Текст вопросов и ответов не хранится |
| Ошибки до потока | JSON `{ ok: false, error, message, details }`: 400 `validation`; 401; 403 (в т.ч. SQL `ASSISTANT_FORBIDDEN`); 409 `business_mismatch` (до тела, лимитов и резерва); 409 `section_off` с `details.section` (владелец выключил раздел, [BUSINESS_SECTIONS](../BUSINESS_SECTIONS.md)), вопрос не тратится; 429 как выше; 503 `assistant_unavailable`, проверка роли, limiter или резерв недоступны |

Источники: [routes](../../apps/web/src/app/api/dashboard/assistant), [HTTP](../../apps/web/src/lib/assistant/assistantHttpService.ts), [цикл](../../apps/web/src/lib/assistant/assistantChatService.ts), [инструменты](../../apps/web/src/lib/assistant/assistantTools.ts), [SQL](../../supabase/migrations/20261230090000_assistant_quota.sql), [изолированный тест](../../scripts/test-assistant-quota-isolated.cjs).

### POST `/api/dashboard/assistant/drafts/[id]/confirm`

<!-- api-contract: POST /api/dashboard/assistant/drafts/[id]/confirm -->

«Записать» на карточке черновика «Помощника» v2 ([ASSISTANT](../assistant/ASSISTANT.md#v2-запись-клиента-из-чата-31-декабря-2026)): единственный путь, которым из помощника появляется запись. Модель этот маршрут не вызывает.

| Поле | Значение |
| --- | --- |
| Доступ | Как у quota (`getBizContextForManagers`, владелец / админ); выключенный помощник — 503 `assistant_unavailable`. SQL `assistant_claim_booking_draft` (только service role) проверяет роль ещё раз; черновик другого бизнеса или другого человека — 404 `assistant_draft_not_found` |
| Тело | `{ client_phone?, client_name? }` (strict). Только для нового клиента (карточка спрашивает у человека, в модель не уходит): телефон нормализуется в E.164 (`0555…` → `+996555…`), плохой — 400 `assistant_phone_invalid`; `client_name` — полное имя, которое подтвердил человек (буквы, пробел, дефис, апостроф, до 60 символов), запись получает его, а не текст модели; плохое — 400 `assistant_name_invalid` |
| Лимиты | 20 запросов в минуту на человека в бизнесе (общий с cancel) → 429 `rate_limit`, `details.retryAfter`; limiter недоступен → 503. Квоту вопросов не тратит, но проверяет, что помощник доступен по тарифу (`assistant_quota.enabled`; нет — 503 `assistant_unavailable`, черновик не трогается) |
| Запись | Черновик захватывается один раз (под блокировкой строки, `proposed` → `confirming`), затем `createInternalBookingRequest` с service client, актором — этим человеком и ключом идемпотентности = id черновика: та же команда, что `POST /api/bookings/internal` (слот, рабочие часы, филиал, тариф, уведомления, `created_via = 'staff'`) |
| Успех | 200 `{ ok: true, booking_id, already_confirmed }`; повторное подтверждение — тот же `booking_id` и `already_confirmed: true`, вторая запись не создаётся |
| Ошибки | 400 `assistant_phone_required` / `assistant_name_invalid` (новый клиент без телефона или имени; черновик освобождается), 400 `validation`; 401; 403; 404 `assistant_draft_not_found`; 409 `business_mismatch` (черновик не трогается); 409 `assistant_draft_busy` (подтверждение уже идёт), 409 `assistant_draft_cancelled`, 409 `assistant_slot_taken` (время заняли — черновик снова `proposed`); 410 `assistant_draft_expired` (старше 30 минут; зависшее подтверждение после `expires_at` + 10 минут — по квитанции команды записи: запись есть — 200 с ней, нет — 410); прочие отказы команды записи — её ответ как есть (черновик освобождается); 503 — исход неизвестен (таймаут, нет результата): черновик остаётся захваченным, повтор через 60 с повторяет тот же идемпотентный запрос, иначе его решит ежедневный `data-retention`; 503 после окончательной ошибки БД (ошибка с кодом, запись не создана) — черновик освобождается; 409 `section_off` с `details.section` (владелец выключил раздел, [BUSINESS_SECTIONS](../BUSINESS_SECTIONS.md)), черновик остаётся |

### POST `/api/dashboard/assistant/drafts/[id]/cancel`

<!-- api-contract: POST /api/dashboard/assistant/drafts/[id]/cancel -->

«Изменить/Отмена» на карточке черновика: черновик больше нельзя подтвердить, человек пишет помощнику, что изменить.

| Поле | Значение |
| --- | --- |
| Доступ и лимиты | Как у confirm; тела нет |
| Успех | 200 `{ ok: true, status }`: `cancelled` или `expired` (уже истёк) |
| Ошибки | 401; 403; 404 `assistant_draft_not_found`; 409 `business_mismatch`; 409 `assistant_draft_confirmed` с `details.booking_id` (уже записан — отменять запись нужно в кабинете), 409 `assistant_draft_busy`; 429; 503 |

Источники: [routes](../../apps/web/src/app/api/dashboard/assistant/drafts), [HTTP](../../apps/web/src/lib/assistant/assistantDraftHttp.ts), [service](../../apps/web/src/lib/assistant/assistantDraftService.ts), [SQL](../../supabase/migrations/20261231090000_assistant_booking_drafts.sql), [изолированный тест](../../scripts/test-assistant-booking-drafts-isolated.cjs).

### GET `/api/dashboard/client-assistant`

<!-- api-contract: GET /api/dashboard/client-assistant -->

«Чат-запись для клиентов» в настройках бизнеса ([ASSISTANT §v3](../assistant/ASSISTANT.md#v3-записаться-в-чате-для-клиентов)).

| Поле | Значение |
| --- | --- |
| Доступ | `getBizContextForManagers`, затем только владелец бизнеса или платформенный админ (как `/api/dashboard/contact-settings`); SQL `client_assistant_settings` проверяет ещё раз → 403 `forbidden`. Заголовок `X-Kezek-Biz-Id` — как у `/api/dashboard/assistant/quota` (409 `business_mismatch` до проверки владельца) |
| Успех | 200 `{ ok: true, deployment_enabled, enabled, available, used, quota, plan_code, resets_at, exhausted_reason, required_plan, whatsapp, telegram, staff }`; `staff` — `{ enabled }` («Клиент может позвать сотрудника») или `null`, если прочитать не удалось; `exhausted_reason`: `not_in_plan` (квота или потолок расходов тарифа равны 0, например «Старт»), `quota`, `cost_cap` или `null`; `required_plan` — самый дешёвый публичный тариф с чат-записью (квота и потолок больше 0) `{code, name_ru, name_ky, name_en}` или `null`, если такого нет или база старше [20261231110000](../../supabase/migrations/20261231110000_billing_ai_quotas_in_plans.sql): страница пишет «Есть в тарифе «…» и выше» со ссылкой на «Тариф и оплата». Денег в ответе нет. `whatsapp` — «Запись через WhatsApp» ([WHATSAPP_ASSISTANT](../assistant/WHATSAPP_ASSISTANT.md)): `{connected, enabled, in_plan, available, url}` (`connected` — развёртывание готово и платформенный выключатель включён; `url` — ссылка `wa.me` с кодом салона или `null`) либо `null`, если прочитать не удалось или база старше [20261231130000](../../supabase/migrations/20261231130000_whatsapp_assistant.sql): тогда строки нет. `telegram` — «Запись через Telegram» ([TELEGRAM_ASSISTANT](../assistant/TELEGRAM_ASSISTANT.md)), та же форма со ссылкой `t.me`; `null` на базе старше [20261231150000](../../supabase/migrations/20261231150000_telegram_assistant.sql) |
| Ошибки | 401; 403; 409 `business_mismatch`; 503 |

### POST `/api/dashboard/client-assistant`

<!-- api-contract: POST /api/dashboard/client-assistant -->

| Поле | Значение |
| --- | --- |
| Доступ | Как у GET; limiter `normal` |
| Тело | Ровно одно: `{ enabled: boolean }` (чат на странице салона) `{ whatsapp_enabled: boolean }` (запись через WhatsApp) , `{ telegram_enabled: boolean }` (запись через Telegram) или `{ staff_enabled: boolean }` (клиент может позвать сотрудника) (strict), иначе 400 `validation` |
| Успех | 200 — то же тело, что у GET, после изменения |
| Ошибки | 400; 401; 403; 409 `business_mismatch` (ничего не меняется); 409 `whatsapp_not_connected` «WhatsApp ещё не подключён» (включение при неготовом развёртывании или выключенной платформе; выключить можно всегда), 409 `whatsapp_not_in_plan` «Запись через WhatsApp не входит в ваш тариф.»; 409 `telegram_not_connected` и `telegram_not_in_plan` — то же для Telegram; 429; 503 |

Источники: [route](../../apps/web/src/app/api/dashboard/client-assistant/route.ts), [HTTP](../../apps/web/src/lib/assistant/clientAssistantHttpService.ts), [service](../../apps/web/src/lib/assistant/clientAssistantQuotaService.ts), [SQL](../../supabase/migrations/20261231100000_client_assistant.sql), [WhatsApp](../../apps/web/src/lib/whatsappAssistant/settings.ts), [SQL WhatsApp](../../supabase/migrations/20261231130000_whatsapp_assistant.sql), [Telegram](../../apps/web/src/lib/telegramAssistant/settings.ts), [SQL Telegram](../../supabase/migrations/20261231150000_telegram_assistant.sql).

### GET `/api/dashboard/booking-cancel-setting`

<!-- api-contract: GET /api/dashboard/booking-cancel-setting -->

«Кто может отменять записи клиентов» ([BOOKING_CANCELLATION](../BOOKING_CANCELLATION.md)) в настройках на сайте и в приложении.

| Поле | Значение |
| --- | --- |
| Доступ | `getBizContextForManagers`. Заголовок `X-Kezek-Biz-Id` другого бизнеса → 409 `business_mismatch` |
| Успех | 200 `{ ok: true, cancel_by: "managers" \| "masters", can_edit }`; `can_edit` — только владелец |
| Ошибки | 401; 403; 409; 500; 503 |

### PUT `/api/dashboard/booking-cancel-setting`

<!-- api-contract: PUT /api/dashboard/booking-cancel-setting -->

| Поле | Значение |
| --- | --- |
| Доступ | Как у GET, затем только владелец (платформенный админ — нет), иначе 403 `forbidden`; SQL `set_booking_cancel_by` проверяет ещё раз. Limiter `normal` |
| Тело | `{ cancel_by: "managers" \| "masters" }` (strict), иначе 400 `validation` |
| Успех | 200 — то же тело, что у GET |
| Ошибки | 400; 401; 403; 409 `business_mismatch` (ничего не меняется); 429; 500; 503 |

Источники: [route](../../apps/web/src/app/api/dashboard/booking-cancel-setting/route.ts), [HTTP](../../apps/web/src/lib/bookingCancelSettingHttpService.ts), [SQL](../../supabase/migrations/20261231200000_booking_cancel_requests.sql).

### GET `/api/dashboard/weekly-digest`

<!-- api-contract: GET /api/dashboard/weekly-digest -->

«Итоги недели» в кабинете и в приложении ([WEEKLY_DIGEST](../digest/WEEKLY_DIGEST.md)): последняя собранная неделя и настройки «Итоги недели на почту» и «Итоги недели в приложении».

| Поле | Значение |
| --- | --- |
| Доступ | `getBizContextForManagers` (владелец, админ, платформенный админ); SQL `weekly_digest_latest` ещё раз проверяет `finance_can_manage_business` → 403 `forbidden`. Заголовок `X-Kezek-Biz-Id` другого бизнеса → 409 `business_mismatch` до чтения. Limiter `read` |
| Успех | 200 `{ ok: true, email_enabled, push_enabled, can_edit, digest }`. `can_edit` — владелец или платформенный админ. `digest` — `null` (ещё не было) или `{ id, week_start, week_end, created_at, tz, money, bookings, lapsed, upcoming, advice }`: `money` — `{ locked: false, turnover, visits }` или `{ locked: true, required_plan: {code, name_ru, name_ky, name_en} \| null }` (тариф без полной аналитики); метрики `{ value, previous, change_pct }` (`change_pct` — целые проценты к прошлой неделе или `null` без прошлой недели); `bookings` — `{ total, no_show, cancelled }`; `lapsed` — `{ locked: false, total, clients: [{ name, visits, last_visit, days_since }] }` (до трёх постоянных клиентов, имя и первая буква фамилии, без телефонов; `total` — все постоянные клиенты, которые давно не были; через 30 дней список имён пуст, число остаётся) или `{ locked: true, required_plan }` (тариф без `analytics_full`); `upcoming` — `{ from, to, bookings, booked_minutes, staff }`, где `staff` — `{ locked: false, rows: [{ staff_id, name, bookings, booked_minutes, level: busy\|normal\|free }] }` или `{ locked: true, required_plan }` (тариф без `branch_analytics`); записи и итог следующей недели — на всех тарифах; `advice` — строка ИИ или `null` |
| Ошибки | 401; 403; 409 `business_mismatch`; 429; 503 `service_unavailable` (без текста базы; миграция не применена — сайт и приложение на 403/404/503 прячут карточку и настройки) |

### PUT `/api/dashboard/weekly-digest`

<!-- api-contract: PUT /api/dashboard/weekly-digest -->

| Поле | Значение |
| --- | --- |
| Доступ | Как у GET, затем только владелец или платформенный админ (иначе 403 `forbidden`); SQL `weekly_digest_set_channels` проверяет ещё раз. Limiter `normal` |
| Тело | `{ email_enabled?: boolean, push_enabled?: boolean }` (strict, хотя бы одно поле; отсутствующее не меняется), иначе 400 `validation` |
| Успех | 200 — то же тело, что у GET, после изменения |
| Ошибки | 400; 401; 403; 409 `business_mismatch` (ничего не меняется); 429; 503 |

### POST `/api/weekly-digest/unsubscribe/[token]`

<!-- api-contract: POST /api/weekly-digest/unsubscribe/[token] -->

Ссылка «Отписаться от итогов недели» из письма: страница `/weekly-digest/unsubscribe/<token>` только показывает бизнес и кнопку (открытие ссылки ничего не меняет), кнопка и почтовый клиент отправляют POST сюда: заголовок письма `List-Unsubscribe` указывает прямо на этот адрес (RFC 8058, `List-Unsubscribe-Post: List-Unsubscribe=One-Click`), в тексте письма — ссылка на страницу.

| Поле | Значение |
| --- | --- |
| Доступ | Анонимно, по токену в пути (`^[A-Za-z0-9_-]{43}$`; в базе только SHA-256). Limiter `normal`. Ссылка действует 90 дней |
| Тело | Не читается (one-click присылает form-encoded `List-Unsubscribe=One-Click`; ответ всё равно 2xx) |
| Успех | 200 `{ ok: true, email_enabled: false, business_name }`: письмо выключено (та же настройка, что в кабинете; push не меняется); повтор безопасен |
| Ошибки | 404 `not_found` (неверный, неизвестный или старый токен; до базы не доходит неверный формат); 429; 503 |

Источники: [routes](../../apps/web/src/app/api/dashboard/weekly-digest/route.ts), [unsubscribe](../../apps/web/src/app/api/weekly-digest/unsubscribe/[token]/route.ts), [HTTP](../../apps/web/src/lib/weeklyDigest/weeklyDigestHttpService.ts), [SQL](../../supabase/migrations/20261231120000_weekly_digest.sql), [изолированный тест](../../scripts/test-weekly-digest-isolated.cjs).

### GET `/api/dashboard/analytics/overview`

<!-- api-contract: GET /api/dashboard/analytics/overview -->

**Устарел (2026-12-29):** сайт его больше не вызывает, оставлен для установленных сборок приложения; новые клиенты используют [`/api/dashboard/reports`](#get-apidashboardreports).

| Часть | Контракт |
| --- | --- |
| Доступ | Manager wrapper; limiter отсутствует |
| Query | Необязательные `startDate`, `endDate`, regex `YYYY-MM-DD`; end по умолчанию сегодня, start — end минус 30 дней. Schema не strict, неизвестные ключи отбрасываются |
| Успех | `data: { summary, byDay }`; summary содержит period, bookings, funnel, revenue; byDay — camelCase показатели `business_daily_stats` |
| Ошибки | 400 validation для query; 401/403; 500 server при ошибке данных; общие исключения |
| Ограничения | Дополнительно проверяются календарь, start≤end и максимум 366 включительных дат. Читает полный JSON-снимок готовых агрегатов, независимо от REST max_rows, кэширует по бизнесу/периоду на 60 секунд; не пересчитывает исходные bookings и не подтверждает актуальность агрегатов |

Точные поля `summary`/`byDay`: объект `payload` в [service](../../apps/web/src/lib/dashboardAnalyticsOverviewService.ts). Источники: [route](../../apps/web/src/app/api/dashboard/analytics/overview/route.ts), [HTTP/schema](../../apps/web/src/lib/dashboardAnalyticsHttpService.ts), [кэш](../../apps/web/src/lib/simpleCache.ts).

### GET `/api/dashboard/analytics/load`

<!-- api-contract: GET /api/dashboard/analytics/load -->

**Устарел (2026-12-29):** как overview — только для установленных сборок приложения.

| Часть | Контракт |
| --- | --- |
| Доступ | Manager wrapper; limiter отсутствует |
| Query | `startDate`/`endDate` как у overview; необязательный `branchId` UUID |
| Успех | `data: { bizId, branchId, period, points }`; point: date, hour, bookingsCount, promoBookingsCount, staffCount, uniqueClientsCount |
| Ошибки | 400 validation; 401/403; 500 server при ошибке данных; общие исключения |
| Ограничения | Полный SQL JSON-снимок `business_hourly_load` по bizId и optional branchId; SQL проверяет принадлежность филиала. Максимум 366 календарных дат, start≤end. Без branchId сохраняются отдельные точки филиалов, а поле branch_id в points не возвращается; staff/client counts нельзя считать уникальными между филиалами. Кэш 60 секунд; ошибка зависимости — non-success |

Источники: [route](../../apps/web/src/app/api/dashboard/analytics/load/route.ts), [HTTP/schema](../../apps/web/src/lib/dashboardAnalyticsHttpService.ts), [service](../../apps/web/src/lib/dashboardAnalyticsLoadService.ts).

Общий [read adapter и проверка диапазона](../../apps/web/src/lib/analyticsReportSnapshot.ts), [SQL snapshots](../../supabase/migrations/20261110110000_reporting_completeness.sql). Статическая и изолированная проверка 2026-11-10; применение миграции к удалённой БД здесь не утверждается.

### POST `/api/dashboard/contact-settings`

<!-- api-contract: POST /api/dashboard/contact-settings -->

| Часть | Контракт |
| --- | --- |
| Доступ | Manager direct, затем `is_super_admin` либо проверка owner_id/owner-роли текущего бизнеса |
| Вход | Поля JSON `contact_phone`, `contact_whatsapp`, `contact_email`, `website_url` (строки либо null), `tz` (часовой пояс бизнеса, строка IANA, ARCH-11), `description` (описание салона, строка либо null; пакет 3), `shift_open_radius_m`, `audience` (для кого салон: `women`, `men` или `all`, [AUDIENCE_SPLIT](../AUDIENCE_SPLIT.md); другое значение — 400 validation) `rankingOptOut` (boolean: `true` — бизнес не участвует в рейтинге лучших мастеров, [RATINGS_V2](../RATINGS_V2.md)) и `reviewRequests` (boolean: «Просить клиентов оставить отзыв» после визита, `businesses.review_requests_enabled`, [REVIEW_REQUESTS](../REVIEW_REQUESTS.md); колонку пишет только сервер, триггер `businesses_guard_review_request_column`). Непустой строгий PATCH: меняются только переданные поля |
| Проверки | Телефоны нормализуются и проверяются E.164; email trim/lowercase, формат и длина <=254; website только HTTPS; пустые строки/null очищают переданное поле; `tz` — зона, которую знает Intl (иначе 400 «Неизвестный часовой пояс»; БД проверяет её ещё раз, DB-16); `description` обрезается по краям, переводы строк Windows приводятся к `\n`, после этого не больше 500 символов (иначе 400 «Описание — не больше 500 символов»; CHECK `businesses_description_length` в БД), пустая строка или null очищают его; пропущенные поля сохраняются |
| Limiter/успех | normal; `data` содержит четыре сохранённых контактных поля, `tz`, `description`, `logo_url`, `shift_open_radius_m`, `audience`, `ranking_opt_out`, `review_requests_enabled` и `walk_in_queue_*` |
| Ошибки | 409 `business_mismatch`: необязательный заголовок `X-Kezek-Biz-Id` называет не текущий бизнес (ничего не меняется), проверяется до права владельца; 403 forbidden без owner/super; 400 validation с details.field; 400 update_failed при ошибке БД; 404 not_found при отсутствии результата; общие исключения |

**Проверено локально 9–10 ноября:** malformed JSON, пустой объект, неизвестные ключи и неверные типы отклоняются до записи по [schema](../../apps/web/src/lib/validation/businessUpdateSchemas.ts). One-field patch сохраняет остальные контакты; проверки [HTTP boundary](../../apps/web/src/__tests__/api/patchContracts.test.ts) и [service](../../apps/web/src/__tests__/lib/businessContactSettingsService.test.ts). Источники: [route](../../apps/web/src/app/api/dashboard/contact-settings/route.ts), [service](../../apps/web/src/lib/businessContactSettingsService.ts), [нормализация](../../apps/web/src/lib/businessContacts.ts), [isBusinessOwner](../../apps/web/src/lib/staffApplicationApprovalService.ts).

### POST, DELETE `/api/dashboard/business-logo`

<!-- api-contract: POST /api/dashboard/business-logo -->
<!-- api-contract: DELETE /api/dashboard/business-logo -->

Фото или логотип салона (пакет 3 онбординга, 30 ноября 2026), показывается на `/b/{slug}`, в карточках каталога и в приложении. Источники: [route](../../apps/web/src/app/api/dashboard/business-logo/route.ts), [service](../../apps/web/src/lib/businessLogoService.ts), [правила](../../apps/web/src/lib/businessProfile.ts), [миграция](../../supabase/migrations/20261130090100_business_description_logo.sql).

| Часть | Контракт |
| --- | --- |
| Доступ | `getBizContextForManagers` (cookie сайта или Bearer приложения), текущий бизнес; затем `is_super_admin` либо владелец (`owner_id`/owner-роль), иначе 403 `forbidden` «Только владелец бизнеса может менять описание и фото» |
| Вход POST | `multipart/form-data`, поле `file`: JPEG, PNG или WebP (`file.type` и тип по первым байтам файла должны совпасть, [imageUpload](../../apps/web/src/lib/imageUpload.ts)), не больше 5 МБ, не больше 10 000 px по стороне и 60 Мпикс (размер читается из заголовка). Расширение и Content-Type берутся из определённого типа, а не из имени файла |
| Вход DELETE | Без тела |
| Эффекты | Service client пишет файл в публичный bucket `avatars` по пути `business-logos/{biz_id}/{время}-{8 hex случайных}.{jpg,png,webp}` (запись в storage из клиентов закрыта), сохраняет публичный URL в `businesses.logo_url`, затем удаляет прежний файл этого бизнеса. Если URL не сохранился, новый файл удаляется. DELETE очищает `logo_url` и удаляет файл. Удаляются только файлы под `business-logos/{biz_id}/` |
| Успех | `data: { logo_url }` — новый публичный URL (POST) или `null` (DELETE и DELETE без фото) |
| Ошибки | 409 `business_mismatch`: необязательный заголовок `X-Kezek-Biz-Id` называет не текущий бизнес (проверяется до права владельца, ничего не меняется); 400 `validation`: нет файла («Выберите фото или логотип»), не тот тип или содержимое («Подойдёт фото в формате JPEG, PNG или WebP»), больше 5 МБ («Фото должно быть не больше 5 МБ»), больше 10 000 px по стороне («Фото слишком большое: не больше 10 000 пикселей по каждой стороне.»); 403; 404, если бизнеса нет; 500 `internal` «Не удалось сохранить фото…» при сбое storage или записи (текст ошибки — только в серверном логе); 429 |
| Limiter | `authenticatedIngress` по адресу (600/мин, общий адрес CGNAT), затем после проверки владельца — на пользователя и бизнес 10 за 10 минут (`checkVerifiedPrincipalRateLimit`, бизнес целиком — 600) |

### POST, DELETE `/api/dashboard/business-cover`

<!-- api-contract: POST /api/dashboard/business-cover -->
<!-- api-contract: DELETE /api/dashboard/business-cover -->

Обложка салона (редизайн клиентских экранов, 8 декабря 2026): одно широкое фото вверху `/b/{slug}`, в карточке каталога и в приложении. Как её показывать клиентам — [CLIENT_REDESIGN_PLAN](../design/CLIENT_REDESIGN_PLAN.md) «Обложка салона». Источники: [route](../../apps/web/src/app/api/dashboard/business-cover/route.ts), [service](../../apps/web/src/lib/businessCoverService.ts), [правила](../../apps/web/src/lib/businessProfile.ts), [миграция](../../supabase/migrations/20261221090000_business_cover.sql).

| Часть | Контракт |
| --- | --- |
| Доступ | Как у `business-logo`: `getBizContextForManagers` (cookie сайта или Bearer приложения), текущий бизнес; затем `is_super_admin` либо владелец, иначе 403 `forbidden` «Только владелец бизнеса может менять описание и фото». Администратор витрину салона не меняет (как логотип и описание) |
| Вход POST | `multipart/form-data`, поле `file`: JPEG, PNG или WebP (`file.type` и тип по первым байтам должны совпасть), не больше 5 МБ, не больше 10 000 px по стороне и 60 Мпикс, не меньше 640 px по длинной стороне и 360 px по короткой. Рекомендуется 16:9; файл хранится как есть, без обрезки (вертикальное фото тоже принимается). Сайт перед отправкой уменьшает большое фото до 2560 px по длинной стороне ([coverImage](../../apps/web/src/lib/coverImage.ts)) |
| Вход DELETE | Без тела |
| Эффекты | Service client пишет файл в публичный bucket `business-covers` (5 МБ и JPEG/PNG/WebP ограничены и на уровне storage; клиентские сессии не видят список и не пишут, restrictive-политика `business_covers_server_only`) по пути `{biz_id}/{время}-{8 hex}.{jpg,png,webp}` с `Cache-Control: max-age=31536000` (путь каждый раз новый), сохраняет публичный URL в `businesses.cover_url`, затем удаляет прежний файл этого бизнеса. Если URL не сохранился, новый файл удаляется. DELETE очищает `cover_url` и удаляет файл. Удаляются только файлы под `{biz_id}/` этого bucket |
| Успех | `data: { cover_url }` — новый публичный URL (POST) или `null` (DELETE и DELETE без обложки) |
| Ошибки | 409 `business_mismatch`: необязательный заголовок `X-Kezek-Biz-Id` называет не текущий бизнес (проверяется до права владельца, ничего не меняется); 400 `validation`: нет файла («Выберите фото для обложки»), не тот тип («Подойдёт фото в формате JPEG, PNG или WebP»), больше 5 МБ («Фото должно быть не больше 5 МБ»), больше 10 000 px, меньше 640 × 360 («Обложка слишком маленькая: нужно хотя бы 640 × 360 пикселей»); 403; 404, если бизнеса нет; 500 `internal` «Не удалось сохранить обложку…» (текст ошибки — только в серверном логе); 429 |
| Limiter | `authenticatedIngress` по адресу, затем на пользователя и бизнес 10 за 10 минут (`checkVerifiedPrincipalRateLimit`) |

## Тариф и оплата

Подписка бизнеса на Kelchi (тарифы v1, [правила](../billing/TARIFFS.md)), реализация 3 декабря 2026 на ветке `feature/tariffs`: [миграция](../../supabase/migrations/20261203090000_billing_tariffs.sql), [bucket чеков](../../supabase/migrations/20261203090100_billing_receipts_bucket.sql), [HTTP](../../apps/web/src/lib/billing/billingDashboardHttpService.ts), [service](../../apps/web/src/lib/billing/billingDashboardService.ts), [коды ошибок](../../apps/web/src/lib/billing/billingErrors.ts). Проверено [route-тестами](../../apps/web/src/__tests__/api/dashboard/billing.test.ts) и [изолированным SQL-набором](../../scripts/test-billing-isolated.cjs) на синтетических данных; на сервере не запускалось.

| Часть | Контракт |
| --- | --- |
| Доступ | `getBizContextForManagers` (cookie сайта или Bearer приложения), текущий бизнес; роль — право, с которым открыт кабинет ([`access`](../BIZ_CONTEXT_RESOLVER_ADR.md#1-что-это)): `owner` (`owner_id` или роль owner) либо `super_admin` (администратор платформы открыл чужой бизнес). Остальные, в том числе мастер, получают 403. Без сессии — 401 |
| Права (TARIFFS §7) | Смотреть и сообщать об оплате — обе роли. Реквизиты покупателя, акцепт оферты, счёт, понижение — только `owner`. Отмена/возобновление продления — `owner` и `super_admin`. Иначе 403 `forbidden` «Тарифом и оплатой управляет только владелец бизнеса.», `details.role` |
| Limiter | Команды: `authenticatedIngress` по адресу, затем на пользователя и бизнес 20 за 10 минут (`checkVerifiedPrincipalRateLimit`); чтения без limiter |
| Деньги | Суммы — целые тыйыны (`*_tyiyn`, 1 сом = 100), цены тарифов — целые сомы (`price_*_som`) |
| Бизнес на экране | Необязательный заголовок `X-Kezek-Biz-Id` у команд и у `GET /api/dashboard/billing`: если он называет не текущий бизнес, ответ 409 `business_mismatch` до проверки роли, limiter и записи. Сайт его отправляет; без заголовка — как раньше |
| Ошибки команд | `error` + `details.code` из SQL: 409 `billing_not_launched`, `billing_unavailable` (нет реквизитов Kelchi или оферты), `offer_outdated`/`offer_not_accepted` (`details.offer_version` — текущая версия), `buyer_missing`, `downgrade_next_period`, `payment_pending`, `invoice_not_open`, `too_many_reports`, `no_paid_period`; 400 `validation` (`details.field`), `promo_invalid`; 404 `not_found`; 500 без текста БД. Сообщения — на языке запроса (FE-10) |

Ограничения тарифа в других командах: активация мастера сверх лимита (создание, приглашение существующего пользователя, «Я сам мастер», восстановление, правка, принятие заявки) — 409 `plan_limit`, `details: { code: "STAFF_LIMIT_REACHED", active, limit, plan, upgrade_to }`; создание акции (`POST /api/dashboard/branches/[branchId]/promotions`), плана пакета (`POST /api/dashboard/visit-package-plans`), продажа пакета (`POST /api/dashboard/clients/[clientId]/visit-packages`) и правка часов смены (`POST /api/dashboard/staff-shifts/[id]/update-hours`) если владелец выключил раздел ([BUSINESS_SECTIONS](../BUSINESS_SECTIONS.md)) — 409 `section_off`, `details: { section }`, иначе на тарифе без раздела — 403 `plan_feature_required`, `details: { feature, required_plan, plan }`. Чтения не меняются. `GET /api/dashboard/staff` и `GET /api/dashboard/branches` добавляют `planLimits: { launched, plan_code, status, active_staff, branches, whatsapp_monthly } | null` (null = лимит не удалось прочитать); `branchLimit` и `canCreateBranch` филиалов учитывают лимит тарифа. До запуска тарифов мастера, филиалы и разделы не ограничены.

### GET `/api/dashboard/billing`

<!-- api-contract: GET /api/dashboard/billing -->

`data`: `launched`; `role`; `can_manage` (owner); `can_cancel_renewal`; `can_report_payment`; `entitlements` — результат `business_entitlements`: `{ launched, plan: {code,name_ru,name_ky,name_en}|null, status: trialing|active|past_due|free|null, subscription: {plan_code,status,billing_cycle,trial_ends_at,current_period_start,current_period_end,grace_ends_at,pending_plan_code,cancel_at_period_end,price_locked_until,promo_code,buyer}|null, limits: {active_staff,branches,whatsapp_monthly,assistant_monthly,client_assistant_monthly} (null = без лимита), usage: {active_staff,branches,whatsapp_this_month,assistant_this_month,client_assistant_this_month}, over_limit: {active_staff,branches}, features[] }` (`plan`/`status` — действующие сейчас, с учётом часов). `whatsapp_monthly` — сообщений WhatsApp клиентам в месяц: до запуска тарифов `billing_settings.whatsapp_prelaunch_quota` (50, с [20261231920000](../../supabase/migrations/20261231920000_booking_whatsapp_and_ai_limits.sql); на базе старше — null), потом тариф. `assistant_monthly` — вопросов ИИ-помощнику «Помощник» в месяц, `client_assistant_monthly` — сообщений клиентов в «Чат-записи для клиентов» в месяц: действующие значения (до запуска тарифов — `billing_settings.*_prelaunch_quota`, в пробный период — меньшее из тарифа и `*_trial_quota`, иначе тариф; 0 — не входит), `*_this_month` — использовано в календарном месяце часового пояса бизнеса, не больше квоты; потолок расходов 0 выключает функцию, и её лимит тогда 0. `ai_state: {assistant, client_assistant}` — `off` (квота или потолок 0), `quota` (вопросы или сообщения кончились), `cost_cap` (достигнут потолок расходов месяца), `ok`: так же, как решают функции резерва, без сумм; `ai_resets_at` — начало следующего месяца в часовом поясе бизнеса. Экран показывает «не входит» для `off` и «лимит исчерпан до {дата}» для `quota`/`cost_cap` ([20261231110000](../../supabase/migrations/20261231110000_billing_ai_quotas_in_plans.sql)); до этой миграции полей нет. Долларовые потолки расходов (`*_cost_cap_micro_usd`) — внутренние и здесь не отдаются; `plans[]` — публичный каталог `{code,name_*,price_month_som,price_year_som,max_active_staff,max_branches,whatsapp_monthly_quota,assistant_monthly_quota,client_assistant_monthly_quota,features,sort}` (две квоты ИИ — действующие значения из `billing_plans`: при потолке расходов 0 квота отдаётся как 0; сами потолки сервер читает, но не отдаёт); `offer: {version,url,tariff_rules_url,accepted,accepted_at,accepted_by_me}` (пустые `offer_url`/`tariff_rules_url` настроек заменяются страницами сайта `/legal/business-offer` и `/legal/tariff-rules`, абсолютный адрес); `tax_profile: {mode: none|vat_included, vat_percent, sales_tax_percent}`; `terms: {grace_days,trial_days,renewal_notice_days,refund_days}`; `open_invoices[]` и `invoices[]` (последние 24: `id,number,plan_code,billing_cycle,period_kind,period_start,period_end,price_tyiyn,discount_tyiyn,total_tyiyn,tax_line,promo_code,status,issued_at,due_at,paid_at,void_reason,has_pending_payment`); `payments[]` (последние 24, `has_receipt` вместо пути); `payment_instructions` — реквизиты продавца `{name,inn,address,bank_name,bik,account,qr_payload,qr_image_url,phone,email}` при открытом счёте, иначе null. Ошибки: 401, 403, 500.

### POST `/api/dashboard/billing/buyer`

<!-- api-contract: POST /api/dashboard/billing/buyer -->

Только owner. Строгий JSON `{ legal_name: 2..300, inn: 14 цифр, address: 5..500 }`. `data: { buyer }`. Нужен до первого счёта (оферта — только для ИП и организаций). 409 `billing_not_launched` до запуска.

### POST `/api/dashboard/billing/accept-offer`

<!-- api-contract: POST /api/dashboard/billing/accept-offer -->

Только owner. `{ offer_version }` — версия, которую показали пользователю (`offer.version`). В журнал `billing_offer_acceptances` пишутся пользователь, бизнес, версия, IP (доверенный заголовок ingress, иначе первый `x-forwarded-for`) и user agent; повтор той же версии ничего не добавляет. `data: { offer_version, accepted_at }`. 409 `offer_outdated`, если версия уже другая; `billing_unavailable`, если оферта не опубликована.

### POST `/api/dashboard/billing/invoices`

<!-- api-contract: POST /api/dashboard/billing/invoices -->

Только owner. `{ plan_code, billing_cycle: month|year }`. Вид счёта решает БД: тот же (или отложенный) тариф оплаченной подписки — `renewal`, дороже — `upgrade`, дешевле — 409 `downgrade_next_period`, иначе `new`. Нужны запуск, реквизиты Kelchi, оферта, покупатель и акцепт текущей версии. Тот же открытый счёт возвращается повторно (`reused: true`); другие открытые счета без сообщения об оплате отменяются (`void`, «superseded»), при сообщении на проверке — 409 `payment_pending`. Номер `KZ-ГГГГ-NNNNNN` без пропусков. Скидка — промокод, привязанный супер-админом. `data: { invoice }` — строка `billing_invoices` (снимки `seller`, `buyer`, `tax_line`, `offer_version`, суммы) и `reused`.

### GET `/api/dashboard/billing/invoices/[id]`

<!-- api-contract: GET /api/dashboard/billing/invoices/[id] -->

Счёт текущего бизнеса для печати: `data: { invoice (все поля, без issued_by), plan: {code,name_*}, payments[], payment_instructions (из снимка продавца, только для issued) }`. 400 при не-UUID, 404 для чужого или несуществующего счёта.

### POST `/api/dashboard/billing/invoices/[id]/report-payment`

<!-- api-contract: POST /api/dashboard/billing/invoices/[id]/report-payment -->

Owner или super_admin. JSON или `multipart/form-data`: `method: qr|bank_transfer`, `paid_on: YYYY-MM-DD` (не позже сегодня и не раньше дня выпуска − 1 в календаре бизнеса), `bank_reference ≤100`, `payer_name ≤200`, `payer_inn` (14 цифр), необязательный файл `receipt` (JPEG/PNG/WebP/PDF по первым байтам, ≤5 МБ). Нужен референс или чек. Сумма = сумма счёта (частичных оплат нет). Чек сохраняется в приватный bucket `billing-receipts` как `{biz_id}/{invoice_id}/{время}-{8 hex}.{ext}`; при отказе команды файл удаляется. Не больше 3 сообщений на проверке на счёт (409 `too_many_reports`). `data: { payment }` (`has_receipt` вместо пути).

### POST `/api/dashboard/billing/cancel-renewal`, `/api/dashboard/billing/resume-renewal`

<!-- api-contract: POST /api/dashboard/billing/cancel-renewal -->
<!-- api-contract: POST /api/dashboard/billing/resume-renewal -->

Owner или super_admin, без тела. Отмена: оплаченный период дорабатывает, затем `free` без грейс-периода; открытый счёт на продление без сообщения об оплате отменяется. 409 `no_paid_period` без оплаченной подписки. `data: { entitlements }`.

### POST `/api/dashboard/billing/downgrade`

<!-- api-contract: POST /api/dashboard/billing/downgrade -->

Только owner. `{ plan_code }` — платный тариф дешевле текущего (иначе 400), `null` снимает. Применяется в конце оплаченного периода; счёт на продление выставляется уже на новый тариф. `data: { entitlements }`.

### POST `/api/dashboard/billing/online-staff`

<!-- api-contract: POST /api/dashboard/billing/online-staff -->

Только owner. `{ staff_ids: uuid[] }` — активные мастера бизнеса, которые остаются в онлайн-записи, когда активных больше лимита тарифа (не больше лимита: иначе 409 `online_staff_over_limit` с `details.limit`; чужой или неактивный мастер — 400 `validation`). Отмеченные идут первыми, остальные места — по дате добавления; остальные мастера работают через ресепшен. `data: { hidden }` — id скрытых из онлайн-записи. Список с отметками приходит в `GET /api/dashboard/billing` как `online_staff` (`null`, когда все активные мастера в онлайн-записи). Источники: [route](../../apps/web/src/app/api/dashboard/billing/online-staff/route.ts), [миграция](../../supabase/migrations/20261206090000_billing_online_staff_choice.sql).

## Дополнительные финансы и роли сотрудников

### GET `/api/dashboard/finance/[id]/stats`

<!-- api-contract: GET /api/dashboard/finance/[id]/stats -->

Локальный re-export `/api/dashboard/staff/[id]/finance/stats`: все входы, две auth-ветки (владелец — cookie или Bearer владельца бизнеса мастера; иначе self Bearer), `data.stats`, ошибки и ограничения периода совпадают с [полным контрактом](STAFF_AND_FINANCE.md#get-apidashboardstaffidfinancestats). Limiter отсутствует. Источники: [alias](../../apps/web/src/app/api/dashboard/finance/[id]/stats/route.ts), [целевой route](../../apps/web/src/app/api/dashboard/staff/[id]/finance/stats/route.ts).

### GET `/api/dashboard/staff/[id]/finance/audit-log`

<!-- api-contract: GET /api/dashboard/staff/[id]/finance/audit-log -->

| Часть | Контракт |
| --- | --- |
| Доступ/вход | Manager + staff, UUID пути; query не читается; limiter отсутствует |
| Успех | `data: { entries }`; до 100 записей, changed_at убывает. `AuditLogEntry`: id, changed_at, changed_by_user_id, changed_by_name, field_changes, message |
| Ошибки | 400 UUID; 401/403 контекста; 404 staff; 500 internal при ошибке основного audit-запроса |
| Ограничения | Только последние 100 без cursor; ошибка загрузки имён профилей игнорируется и даёт null. Наличие списка не доказывает, что все финансовые изменения вообще записали аудит |

Источники: [route](../../apps/web/src/app/api/dashboard/staff/[id]/finance/audit-log/route.ts), [HTTP](../../apps/web/src/lib/staffFinanceAuditLogHttpService.ts), [service и AuditLogEntry](../../apps/web/src/lib/staffFinanceAuditLogService.ts).

### POST `/api/dashboard/staff/[id]/shift/close`

<!-- api-contract: POST /api/dashboard/staff/[id]/shift/close -->

| Часть | Контракт |
| --- | --- |
| Доступ | Manager wrapper, UUID staffId пути; service отдельно читает staff и сравнивает biz_id |
| Query | Необязательная `date`: календарная YYYY-MM-DD, год 1900–2100; без неё сегодня в TZ. Другие query не читаются |
| Body | Строгая `closeShiftSchema`: обязательные expectedShiftId UUID и expectedRevision (целое safe >=0) исходного снимка; optional items (max1000), totalAmount, consumablesAmount; непустые items либо присутствующий totalAmount обязательны. Иные поля, включая hoursWorked, отклоняются |
| Limiter/успех | critical; `data: { shift }`, тип StaffShiftRow сервиса |
| Ошибки | 400 validation даты/body/нет смены/SQL-валидация; 401/403 контекста; 403 forbidden чужой staff, 404 not_found отсутствующий staff; 409 **validation** при несовпадении снимка, revision, настроек или цены; 500 internal при чтении/RPC/неполном результате; 429 limiter |

Закрывает сохранённый ledger, не сохраняет новые позиции. Отсутствующие items превращаются в [], поэтому один totalAmount не гарантирует успех для непустой смены. Обновлено 10 ноября: backend передаёт actor, revision, настройки и предварительный расчёт core-domain в `close_staff_shift_command`; доли команда считает сама ([private.shift_money](../../supabase/migrations/20261231560000_shift_money_one_formula.sql)); attendance, пакет/акция, итог смены и агрегаты фиксируются вместе либо откатываются. Уже закрытая смена — идемпотентный 200. Уведомление после commit не является частью транзакции и не гарантирует доставку. Общий контракт и оставшиеся ограничения manual Close — [STAFF_AND_FINANCE](STAFF_AND_FINANCE.md#post-apistaffshiftclose); [SQL](../../supabase/migrations/20261109091100_atomic_shift_commands.sql), [адаптер](../../apps/web/src/lib/staffShift/financeCommand.ts).

Источники: [route](../../apps/web/src/app/api/dashboard/staff/[id]/shift/close/route.ts), [HTTP](../../apps/web/src/lib/dashboardStaffShiftCloseHttpService.ts), [service](../../apps/web/src/lib/dashboardStaffShiftCloseService.ts), [schemas](../../apps/web/src/lib/validation/schemas.ts), [ledger comparison](../../apps/web/src/lib/staffShift/savedLedger.ts).

## Расписания и отсутствия

Следующие schedule/time-off операции работают всегда: переключателя `SCHEDULE_V2_ENABLED` и ответа 503 с 23 декабря 2026 нет. В перечисленных route/helpers limiter отсутствует.

### GET `/api/staff/[id]/schedule`

<!-- api-contract: GET /api/staff/[id]/schedule -->

| Часть | Контракт |
| --- | --- |
| Доступ | Manager direct, staffId пути; сервис проверяет шаблон из 36 hex/hyphen символов, затем RPC |
| Query: календарь | `from`, `to`: календарные YYYY-MM-DD; from по умолчанию сегодня в timezone бизнеса, to — from +13 дней |
| Query: черновик | Наличие `draftKind` выбирает режим draft: `week`/`day` и обязательный `draftDate`; from/to этой веткой не используются. `cycles=1` — клиент понимает сменный график (сайт и приложение с шага 7) |
| Успех | `data` — ScheduleSnapshot (`revision`, `timezone`, `today`, `days`) либо draft (`days`, `branchId`, `source`, `revision`) из RPC. Черновик недели дополняется `planned`: недели, сохранённые на даты после `draftDate`, по одной на дату начала (последняя ревизия), поля `from`, `branchId`, `days`. День с `source: absence` (и черновик такого дня) получает необязательное `time_off_kind`: `day_off` для выходного, `absence` для отпуска и прочего; поля нет, если `DAY_OFF_PICKS_ENABLED` выключен или вид не прочитался. День закрытого филиала: `intervals: []`, прежний `source` и необязательные `branch_closed: true`, `branch_closed_until`, `branch_closed_note`; черновик такого дня отдаёт часы под закрытием |
| Сменный график | С [20261231350000](../../supabase/migrations/20261231350000_schedule_cycles.sql): черновик недели, если действует цикл, — `days` с ключами `1…cycleLength` и поля `cycleLength` (2–28), `cycleStart` (дата, от которой считается день 1); запланированный цикл в `planned` несёт `cycleLength`, счёт от его `from`. Без `cycles=1` такой черновик (действующий или запланированный цикл) не отдаётся: 409 `SCHEDULE_CYCLE_UNSUPPORTED` с локализованным текстом «изменить на сайте или в новой версии приложения» |
| Ошибки | 503 выключено; SCHEDULE_NOT_FOUND →404, SCHEDULE_FORBIDDEN →403, SCHEDULE_STALE →409, SCHEDULE_CYCLE_UNSUPPORTED →409; прочие известные SCHEDULE-коды →400; неизвестные исключения — handleApiError |

SQL `read_staff_schedule` дополнительно проверяет порядок диапазона и разницу <=62 дня, связывает staff с biz. Draft читает исходный план, а не массив effective days. Источники: [route](../../apps/web/src/app/api/staff/[id]/schedule/route.ts), [HTTP/readSchedule](../../apps/web/src/lib/scheduling/server.ts), [ScheduleSnapshot](../../apps/web/src/lib/scheduling/model.ts), [RPC definitions](../../supabase/migrations_archive/20260918130000_explicit_staff_schedules.sql).

### GET `/api/dashboard/schedule/week`

<!-- api-contract: GET /api/dashboard/schedule/week -->

«График» команды (шаг 5 [плана](../design/SCHEDULE_SIMPLIFICATION.md)): неделя всех активных мастеров, одна на сайте (`/dashboard/schedule`) и в приложении.

| Часть | Контракт |
| --- | --- |
| Доступ/вход | `getBizContextForManagers`: cookie сайта или Bearer приложения, текущий бизнес; владелец (и старая роль `admin`). [Администратор филиала](../ADMINISTRATOR.md) сюда не попадает: график ему закрыт. Пока модель выключена — 503 до auth |
| Query | `from` — любая дата YYYY-MM-DD недели; ответ начинается с её понедельника. Без `from` — текущая неделя в часовом поясе бизнеса. Неверная дата — 400 validation |
| Успех | `data: { today, timezone, from, to, dates[7], branches[{id,name}], staff[], daysOffSettings }`. `staff[]` — активные мастера по имени (до 200): `id`, `name`, `branchId` (основной филиал), `revision` (для `expectedRevision` при правке дня), `scheduleSet`, `days[7]`. Дни — те же объекты, что в `GET /api/staff/[id]/schedule` (`source`, `intervals`, `breaks`, `branch_id`, необязательные `time_off_kind` и `branch_closed*`). `scheduleSet: false` — у мастера нет обычного графика с часами ни действующего, ни запланированного (пустая неделя тоже «не задан»), и он не на старых правилах. `daysOffSettings` — на сервере включены выходные мастеров (`DAY_OFF_PICKS_ENABLED`): под неделей ссылка «Настройки выходных» |
| Ошибки | 503 выключено; 401/403 доступ; 400 validation; прочее — 500 без текста базы |
| Эффекты | Только чтение: `read_staff_schedule` по каждому мастеру (по 8 параллельно), один запрос недель `staff_schedule_versions` и один — видов отсутствий. Миграции не нужно. Правка дня идёт прежними маршрутами: `POST /api/staff/[id]/schedule` (часы, «Вернуть обычный график») и `/api/staff/[id]/time-off` («Не работает», отмена, «Выйти раньше») |

Источники: [route](../../apps/web/src/app/api/dashboard/schedule/week/route.ts), [service](../../apps/web/src/lib/scheduling/teamWeek.ts), [чтение ответа](../../packages/shared-client/src/teamWeek.ts).

### GET `/api/staff/me/schedule`

<!-- api-contract: GET /api/staff/me/schedule -->

| Часть | Контракт |
| --- | --- |
| Доступ/вход | Staff cookie сайта или Bearer приложения (S3, 26 ноября 2026: [getStaffContextForRequest](../../apps/web/src/lib/authBiz.ts)); карточка — заголовок `X-Kezek-Staff-Id`, иначе запомненная (cookie) или единственная. Календарные from/to и defaults как выше. |
| Успех | `data: ScheduleSnapshot`; дни с `source: absence` могут нести `time_off_kind`, дни закрытого филиала — `branch_closed*`, как выше |
| Ошибки | Те же ошибки schedule; draftKind явно даёт 403 forbidden. Вызов не предоставляет staff публикацию |
| Эффекты | Чтение расписания; получение staff-контекста может синхронизировать отсутствующую роль staff |

Источники: [route](../../apps/web/src/app/api/staff/me/schedule/route.ts), [общий handler](../../apps/web/src/lib/scheduling/server.ts), [тип](../../apps/web/src/lib/scheduling/model.ts).

### GET `/api/staff/me/time-off`

<!-- api-contract: GET /api/staff/me/time-off -->

| Часть | Контракт |
| --- | --- |
| Доступ/вход | Staff cookie сайта или Bearer приложения через [getStaffContextForRequest](../../apps/web/src/lib/authBiz.ts); карточка — как у `/api/staff/me/schedule` |
| Запрос | `from`, `to` — YYYY-MM-DD, from <= to; иначе 400 validation |
| Успех | `data.items`: до 100 активных (не отменённых) отсутствий мастера, пересекающих диапазон, только `date_from`, `date_to`, `kind` (`absence` — отпуск/больничный/другое, `day_off` — выбранный или назначенный выходной); причина не отдаётся. Пока `DAY_OFF_PICKS_ENABLED` выключен, колонка не читается и `kind` всегда `absence` |
| Ошибки | 400 validation; ошибки staff-контекста; прочее — handleApiError |
| Эффекты | Только чтение через service client: RLS `staff_time_off` открыта лишь руководителям. Работает и при выключенной явной модели расписаний: приложение показывает эти дни в «Моём расписании» как отсутствие, как экран смены называет их выходным |

Источники: [route](../../apps/web/src/app/api/staff/me/time-off/route.ts).

### Просьбы о выходном

Шаг 9 [плана](../design/SCHEDULE_SIMPLIFICATION.md), миграция [20261231360000](../../supabase/migrations/20261231360000_staff_time_off_requests.sql): мастер просит дни, владелец согласует или отклоняет. Таблица `staff_time_off_requests` (мастер, с, по, комментарий, статус, кто и когда решил, ссылка на созданное отсутствие); писать в неё можно только функциями, читать — мастеру свои строки, владельцу строки бизнеса (RLS). База без миграции — 503 `unavailable`, сайт и приложение тогда прячут блок. Ответ строки: `{ id, staffId, staffName, from, to, comment, status, createdAt, decidedAt, note }`, `status` — `pending | approved | declined | cancelled | expired` (`expired` — просьба без ответа, чьи дни прошли; в базе она остаётся `pending`). Разбор ответа: [timeOffRequests](../../packages/shared-client/src/timeOffRequests.ts). Уведомления — через `day_off_notification_outbox`, как у выходных: push и Telegram, тихие часы 22:00–09:00; отправляются сразу после ответа маршрута.

#### GET `/api/staff/me/time-off-requests`

<!-- api-contract: GET /api/staff/me/time-off-requests -->

| Часть | Контракт |
| --- | --- |
| Доступ/вход | Staff cookie сайта или Bearer приложения через [getStaffContextForRequest](../../apps/web/src/lib/authBiz.ts); карточка — заголовок `X-Kezek-Staff-Id`, как у `/api/staff/me/schedule` |
| Успех | `data: { today, items }`: просьбы этой карточки — ждущие ответа и все за последние 30 дней, новые первыми, до 50. `staffName` пусто |
| Ошибки | 503 выключено или нет миграции; ошибки staff-контекста; прочее — 500 без текста базы |

#### POST `/api/staff/me/time-off-requests`

<!-- api-contract: POST /api/staff/me/time-off-requests -->

| Часть | Контракт |
| --- | --- |
| Доступ/вход | Как GET; лимит запросов `normal`. Body строго `{ from, to, comment? }`: YYYY-MM-DD, from не раньше сегодня бизнеса, to >= from, не больше 93 дней; `comment` до 240 символов (trim, пустой — null). Лишний ключ (например `staffId`) — 400 |
| Успех | `data` — созданная просьба (`pending`). RPC `request_staff_time_off(p_actor = пользователь сессии, …)`: мастер просит только за свою карточку. Владельцу (и старой роли `admin`) уходит уведомление `time_off_requested` |
| Ошибки | 400 validation; 403 `forbidden` — карточка не этого пользователя; 404 `not_found`; 409 `time_off_request_overlap` — на эти дни уже есть ждущая просьба; 409 `time_off_request_already_off` — в эти дни уже стоит отсутствие или выходной; 409 `time_off_request_limit` — 10 ждущих просьб; сообщения локализованы |

#### POST `/api/staff/me/time-off-requests/[id]/cancel`

<!-- api-contract: POST /api/staff/me/time-off-requests/[id]/cancel -->

| Часть | Контракт |
| --- | --- |
| Доступ/вход | Как GET; `id` — UUID (иначе 404) |
| Успех | `data` — просьба со статусом `cancelled` («Отозвать»). Уведомлений нет |
| Ошибки | 403 чужая; 404 нет; 409 `time_off_request_decided` — владелец уже ответил |

#### GET `/api/dashboard/schedule/time-off-requests`

<!-- api-contract: GET /api/dashboard/schedule/time-off-requests -->

| Часть | Контракт |
| --- | --- |
| Доступ/вход | `getBizContextForManagers` (владелец, старая роль `admin`); другой бизнес в заголовке `X-Kezek-Biz-Id` — 409. [Администратор филиала](../ADMINISTRATOR.md) сюда не попадает |
| Успех | `data: { today, items }`: ждущие ответа просьбы бизнеса, чей последний день не прошёл, по дате начала, до 100, с `staffName`. Сайт и приложение показывают их под «Нужно решить» в «Графике» |
| Ошибки | 503; 401/403 доступ; прочее — 500 без текста базы |

#### POST `/api/dashboard/schedule/time-off-requests/[id]`

<!-- api-contract: POST /api/dashboard/schedule/time-off-requests/[id] -->

| Часть | Контракт |
| --- | --- |
| Доступ/вход | Как GET; лимит `normal`. Body строго `{ decision: 'approve' \| 'decline', note?, closeWithBookings?, confirmOverRule? }`; `note` до 240 символов — комментарий мастеру; два флага значат только при `approve` |
| Согласовать | RPC `decide_staff_time_off_request` вызывает `create_staff_absence` со всеми её проверками (записи клиентов, закрытия филиала, правило группы выходных, «последнее сохранение побеждает»); дни, уже прошедшие, отрезаются. Отказ оставляет просьбу ждущей и отдаётся как у `POST /api/staff/[id]/time-off`: 409 со [списком записей](#отказ-графика-из-за-записей) (повторить с `closeWithBookings: true` — «Закрыть и решить позже»), 409 `day_off_occupied` (повторить с `confirmOverRule: true`), 409 `day_off_overlap`, SCHEDULE_ABSENCE_OVERLAP |
| Успех | `data: { request, openBookings }` — просьба `approved`/`declined` и сколько записей осталось решить. Мастеру уходит `time_off_request_approved`/`declined` (с комментарием); отдельного «график изменён» при согласовании нет |
| Ошибки | 400 validation; 403 не владелец; 404 нет; 409 `time_off_request_decided` — уже решена или отозвана; 409 `time_off_request_past` — дни прошли |

#### Уведомление «Ваш график изменён»

Триггеры миграции на `staff_schedule_versions` (новая неделя, день, цикл, «Вернуть обычный график», перевод в другой филиал) и `staff_time_off` (отсутствие поставлено или снято, «Выйти раньше») ставят мастеру `schedule_changed` с датами изменения, если менял не он сам и не система и дни не прошли. Несколько изменений до отправки сливаются в одно. Выходные мастеров (`kind = day_off`) и закрытия филиала сюда не входят: у них свои уведомления или их нет. Источники: [handlers](../../apps/web/src/lib/scheduling/timeOffRequests.ts), [routes](../../apps/web/src/app/api/staff/me/time-off-requests/route.ts), [worker](../../apps/web/src/lib/notifications/dayOffNotificationOutbox.ts).

### GET, POST `/api/staff/ranking-consent`

<!-- api-contract: GET /api/staff/ranking-consent -->
<!-- api-contract: POST /api/staff/ranking-consent -->

| Часть | Контракт |
| --- | --- |
| Доступ | Staff cookie сайта или Bearer приложения через [getStaffContextForRequest](../../apps/web/src/lib/authBiz.ts) (карточка — как у `/api/staff/me/schedule`, заголовок выбора карточки учитывается); POST — limiter `normal` |
| GET | `data: { optIn, businessOptOut, places, rankingsOpen }`: `rankingsOpen` — у бизнеса есть активный филиал в городе, где открыт рейтинг (аудит P2: не меньше 10 одобренных бизнесов с отзывами, не отключивших рейтинг, [rankingsOpen](../../apps/web/src/lib/rankings/rankingsOpen.ts), кэш около часа); `false` — кабинет мастера прячет карточку рейтинга и ссылку на /top. Согласие мастера (`staff.ranking_opt_in`), отключил ли владелец участие бизнеса, места мастера в топ-10 последних 24 снимков, новые первыми: `{period_kind, period_start, city, specialty, place, score, reviews_count, returning_share, clients_count}` |
| POST | Тело `{"optIn": true\|false}` (строго, другие ключи — 400 `validation` «Укажите optIn: true или false»); `data: { optIn }`. Мастер меняет только своё согласие; клиентские сессии писать колонку не могут (триггер) |
| Ошибки | 400; ошибки staff-контекста (401/403); 404, если карточки нет; 500 |

Источники: [route](../../apps/web/src/app/api/staff/ranking-consent/route.ts), [HTTP](../../apps/web/src/lib/rankings/rankingsHttpService.ts), [service](../../apps/web/src/lib/rankings/rankingPlacesService.ts); правила — [RATINGS_V2](../RATINGS_V2.md).

### GET `/api/dashboard/rankings`

<!-- api-contract: GET /api/dashboard/rankings -->

| Часть | Контракт |
| --- | --- |
| Доступ | Владелец и управляющие через [getBizContextForManagers](../../apps/web/src/lib/authBiz.ts) (cookie или Bearer) |
| Успех | `data: { optedOut, consenting, total, places, rankingsOpen }`: `rankingsOpen` — как у `GET /api/staff/ranking-consent` (`false` прячет карточку «Ваши мастера в рейтинге Kelchi»); отключено ли участие бизнеса, сколько активных мастеров согласились из всех активных, места мастеров бизнеса в топ-10 за 12 месяцев `{staff_id, full_name, period_kind, period_start, city, specialty, place, score, reviews_count, returning_share, clients_count}` |
| Ошибки | 401/403 контекста; 500 |

Источники: [route](../../apps/web/src/app/api/dashboard/rankings/route.ts), [service](../../apps/web/src/lib/rankings/rankingPlacesService.ts).

#### Отказ графика из-за записей

Один вид 409 у шести изменений: неделя и день (`POST /api/staff/[id]/schedule`, в том числе `reset-day`), отсутствие (`POST /api/staff/[id]/time-off`), часы филиала (`POST /api/branches/[id]/schedule`, `POST /admin/api/businesses/[id]/branches/[branchId]/schedule`), перевод (`POST /api/staff/[id]/transfer`), закрытие филиала (`POST /api/branches/closures`). Код `error` и `message` у каждого свои, как раньше; к ним добавлены:

- `details`: до 20 ближайших записей по времени `[{ id, start_at, end_at, timezone, client_name, staff_name, services: [{ name_ru, name_ky, name_en }] }]`. Только те, которые этот человек вправе открыть: решает база (`schedule_conflict_bookings` → `_internal_booking_actor_allowed`), телефона нет. Поля имён могут быть `null`, если имена не прочитались: неделя и день тогда сохраняют время записей, остальные отказы остаются без `details`.
- Мешают только визиты, которые ещё не закончились. До [20261231750000](../../supabase/migrations/20261231750000_past_visits_do_not_hold_the_schedule.sql) неделя и день с сегодняшнего числа считали и состоявшиеся сегодня.
- `total`: сколько записей мешает всего, вместе с непоказанными. Нет, если база ещё без миграции 20261231240000.

Отсутствие и закрытие филиала можно сохранить и поверх записей: повторить `POST /api/staff/[id]/time-off` или `POST /api/branches/closures` с `closeWithBookings: true`, записи уйдут в [«Нужно решить»](BOOKING_AND_CATALOG.md#get-apibookingsto-decide). У остальных четырёх изменений такого пути нет.

Старые сборки приложения читают из `details` только `id` и `start_at`. Разбор ответа общий для сайта и приложения: [scheduleConflicts.ts](../../packages/shared-client/src/scheduleConflicts.ts), сервер — [conflictBookings.ts](../../apps/web/src/lib/scheduling/conflictBookings.ts).

### POST `/api/staff/[id]/schedule`

<!-- api-contract: POST /api/staff/[id]/schedule -->

| Часть | Контракт |
| --- | --- |
| Доступ | Manager direct; RPC получает actor=userId, bizId и staffId |
| Публикация | `PublishSchedule`: kind week/day, from YYYY-MM-DD, branchId UUID, expectedRevision целое safe >=0, days. Для week ровно ключи 1–7; для day — day. Необязательный `cycleLength` (целое 2–28, только kind week) — сменный график: ровно ключи 1…cycleLength, день цикла = (дата − from) % cycleLength + 1; передаётся в RPC как `p_cycle_length`, без него вызов прежний. Каждый день содержит только intervals/breaks, не более 8 диапазонов каждого вида, HH:mm, упорядочены без пересечений, breaks внутри рабочих intervals |
| Сброс дня | Тело с `action: reset-day`, from и expectedRevision; вызывает отдельный reset RPC |
| Успех | `data` — успешный результат RPC, в определении publish: ok, revision, id |
| Ошибки | 503 выключено; 400 SCHEDULE_INVALID/INVALID_BRANCH/OUTSIDE_BRANCH_HOURS/WEEK_REQUIRED; 403 SCHEDULE_FORBIDDEN; 404 SCHEDULE_NOT_FOUND; 409 SCHEDULE_STALE либо conflict со списком записей (ниже); другие исключения — handleApiError |

RPC проверяет actor, активность staff/филиала, будущую дату и revision, создаёт версию расписания с проверкой бронирований. Reset создаёт версию дня, возвращающую обычную неделю, не удаляет историю. Эти свойства описывают репозиторный SQL, не доказанную установленную версию. Неверный JSON идёт в общий catch, без отдельной стабильной ветки JSON-validation.

Источники: [route](../../apps/web/src/app/api/staff/[id]/schedule/route.ts), [handler](../../apps/web/src/lib/scheduling/server.ts), [тип/валидатор](../../apps/web/src/lib/scheduling/model.ts), [publish RPC](../../supabase/migrations_archive/20260918130000_explicit_staff_schedules.sql), [reset RPC](../../supabase/migrations_archive/20261008065051_complete_schedule_operations.sql).

### GET `/api/staff/[id]/time-off`

<!-- api-contract: GET /api/staff/[id]/time-off -->

| Часть | Контракт |
| --- | --- |
| Доступ/вход | Manager direct с явным BizAccessError catch; корректный UUID staffId и активный staff текущего бизнеса; query не читается |
| Успех | `data: { today, items }`; today в timezone бизнеса, до 100 строк по date_from убыванию; поля id,date_from,date_to,reason,created_at,cancelled_at,kind (`absence` \| `day_off`; при выключенном `DAY_OFF_PICKS_ENABLED` — всегда `absence`, колонка не читается) |
| Ошибки | 503 выключено; 401/403 контекста; 404 неверный ID/нет активного staff; прочие ошибки через handleApiError |
| Ограничения | Включает отменённые отсутствия; cursor/page нет, полная история не обещается. После «Выйти раньше» ([20261231340100](../../supabase/migrations/20261231340100_end_absence_early.sql)) отменённый оригинал не показывается, его остаток до вчера приходит с `ended_early: true`; связь читается вторым запросом только при отменённых строках в списке, на базе без колонки список отдаётся как есть |

Источники: [route](../../apps/web/src/app/api/staff/[id]/time-off/route.ts), [staffTimeOffHttp](../../apps/web/src/lib/scheduling/timeOffServer.ts).

### POST `/api/staff/[id]/time-off`

<!-- api-contract: POST /api/staff/[id]/time-off -->

| Часть | Контракт |
| --- | --- |
| Доступ | Как GET time-off |
| Body | from/to — существующие YYYY-MM-DD; from >= сегодня бизнеса, to >= from, разница <=365 дней; optional reason string/null, длина <=240; причина trim, пустая становится null. С `DAY_OFF_PICKS_ENABLED`: optional `confirmOverRule` boolean; optional `closeWithBookings` boolean (работает и без флага, нужна миграция 20261231280000; не boolean — 400): закрыть дни, хотя есть записи клиентов, записи остаются; ключ `kind` — 400 invalid (выходные ставятся только через `/api/dashboard/days-off`) |
| Успех | `data` — созданная строка с полями GET (включая `kind: "absence"`) и `overRuleDays: string[]` — дни, назначенные сверх правила «один отдыхающий в группе филиалов» (без флага — всегда `[]`) и `openBookings: number` — сколько записей осталось решить (не 0 только с `closeWithBookings`); записывается created_by=userId. С флагом запись идёт через RPC `create_staff_absence` (при выключенной настройке бизнеса это прежняя вставка) |
| Ошибки | 400 invalid для входа/SCHEDULE_INVALID; 409 conflict для SCHEDULE_BOOKING_CONFLICT (со [списком записей](#отказ-графика-из-за-записей)) и SCHEDULE_ABSENCE_OVERLAP; с флагом и включённой настройкой — 409 `day_off_overlap` (`details.days: ["YYYY-MM-DD"]` — выбранные выходные мастера в диапазоне) и 409 `day_off_occupied` (`details.days: [{ date, occupants }]`; повторить с `confirmOverRule: true`); общие 503/401/403/404 и неожиданные ошибки как GET |

В HTTP нет строгого запрета неизвестных полей. Проверка пересечений bookings/отсутствий делегирована БД; catch только отображает её маркеры. Источники: [route](../../apps/web/src/app/api/staff/[id]/time-off/route.ts), [handler](../../apps/web/src/lib/scheduling/timeOffServer.ts), [validDate](../../apps/web/src/lib/scheduling/model.ts).

### PATCH `/api/staff/[id]/time-off`

<!-- api-contract: PATCH /api/staff/[id]/time-off -->

| Часть | Контракт |
| --- | --- |
| Доступ/вход | Как GET; JSON `id` UUID существующего отсутствия. Без `endEarly` это отмена, не редактирование дат. `endEarly: true` — «Выйти раньше» (не boolean — 400) |
| Успех | `data` — строка после записи cancelled_at/cancelled_by; update повторно фильтрует staffId,bizId и cancelled_at IS NULL |
| «Выйти раньше» | RPC `end_staff_absence_early` (права как у `create_staff_absence`: владелец, старая роль admin, платформа; администратор филиала и мастер — 403). Отсутствие, начавшееся раньше сегодня, отменяется и создаётся заново с первого дня по вчера (причина и отметка «закрыто с записями» копируются, `ended_early_from` — ссылка на оригинал); начавшееся сегодня отменяется целиком. Ответ: остаток с `ended_early: true` или отменённая строка, плюс `works_from` (сегодня бизнеса). 400 — ещё не началось (это обычная отмена), выбранный выходной (`kind = day_off`), `ABSENCE_OVER` (уже кончилось); 409 — уже отменено или изменено; 409 со списком записей — если остаток задел живую запись (почти невозможно: дни прошли). Уведомлений нет |
| Ошибки | 400 invalid при ID или date_from < today без `endEarly` (сообщение называет «Выйти раньше»); 404 нет отсутствия; 409 уже отменено/конкурентно изменено; остальные как POST |
| Эффекты | История сохраняется; отсутствие с date_from == today отменять код разрешает, ограничение использует строго < today. R4: с `DAY_OFF_PICKS_ENABLED` строка `kind = day_off` снимается через RPC `release_day_off` (как «Снять выходной» руководителя: журнал, уведомления мастеру и коллегам), форма ответа та же; отказы RPC (например 409 `day_off_past`) отдаются как в [выходных мастеров](#выходные-мастеров). Если активной заявки уже нет или настройка бизнеса выключена, строка отменяется напрямую, а триггер закрывает заявку. Старые сборки приложения продолжают работать |

Источники: [route](../../apps/web/src/app/api/staff/[id]/time-off/route.ts), [handler](../../apps/web/src/lib/scheduling/timeOffServer.ts).

### GET `/api/staff/work-locations`

<!-- api-contract: GET /api/staff/work-locations -->

| Часть | Контракт |
| --- | --- |
| Доступ | Manager direct; bizId из контекста, query bizId не выбирает бизнес |
| Query | Обязательные from/to, календарные YYYY-MM-DD, to >= from, разница <=62 дня; прошлые даты manager-ветка не запрещает |
| Успех | `{ ok: true, data: [...], availabilityComplete: boolean }`; строки staff_id,branch_id,date_on |
| Ошибки | 400 validation диапазона/формата бизнес-ID; прочие — handleApiError |
| Ограничения | Explicit-ветка вызывает read_staff_work_locations; актуальное определение включает **основной филиал тоже**. Legacy выбирает только активные date-rules, availabilityComplete=false. Значение true отражает переключатель реализации, не доказательство полной доступности runtime |

Источники: [route](../../apps/web/src/app/api/staff/work-locations/route.ts), [handler](../../apps/web/src/lib/scheduling/locations.ts), [позднее RPC definition](../../supabase/migrations_archive/20261015075000_work_locations_include_home_days.sql).

## Планы и клиентские пакеты визитов

Manager-операции ниже используют manager wrapper. К указанным ошибкам добавляются 401/403 контекста и общие исключения. Наличие пакета не доказывает оплату или успешное списание визита в booking flow: эти операции имеют отдельные пути и риски, включая [ENG-04](../ENGINEERING_FINDINGS.md).

### GET `/api/dashboard/visit-package-plans`

<!-- api-contract: GET /api/dashboard/visit-package-plans -->

| Часть | Контракт |
| --- | --- |
| Вход/limiter | Query не читается; limiter отсутствует |
| Успех | `data: { plans }`, все планы бизнеса по created_at убыванию; полный mapVisitPackagePlan ниже, включая `price` (число или null, с 2026-12-19) |
| Ошибки/ограничения | 500 server при ошибке БД, без её текста (только в серверном логе, ENG-47); активность не фильтруется; нет пагинации |

Источники: [route](../../apps/web/src/app/api/dashboard/visit-package-plans/route.ts), [HTTP](../../apps/web/src/lib/visitPackagePlansHttpService.ts), [VisitPackagePlanRow и mapVisitPackagePlan](../../apps/web/src/lib/visitPackagePlansService.ts).

### POST `/api/dashboard/visit-package-plans`

<!-- api-contract: POST /api/dashboard/visit-package-plans -->

| Часть | Контракт |
| --- | --- |
| Body | Строгая visitPackagePlanSchema: name_ru 1–200; optional nullable name_ky/name_en <=200; visit_count целое 1–1000; validity_days целое 1–3650; optional nullable service_id UUID и branch_ids UUID[] (до 100); optional nullable `price` > 0 и ≤ 100 000 000, до тыйына. План с ценой — предоплата: `discount_type`/`discount_value` необязательны и не действуют (без них хранится percent 0). План без цены — клубная карта: скидка обязательна, процент 1–100 или цена за визит больше 0 (с 2026-12-27, [CHECK visit_package_plans_card_discount_check](../../supabase/migrations/20261227090000_visit_package_terms.sql)) |
| Limiter/успех | normal; `data: { plan }` с id,name_ru,visit_count,validity_days,discount_type,discount_value,price,is_active,created_at |
| Ошибки/эффекты | 409 `business_mismatch`: необязательный заголовок `X-Kezek-Biz-Id` называет не текущий бизнес (план не создаётся); 400 validation schema; 400 `details.code`: `PLAN_DISCOUNT_REQUIRED` (карта без скидки), `PLAN_DISCOUNT_INVALID` (процент вне 1–100, цена за визит 0; так же отвечает CHECK базы 23514), `PLAN_SERVICE_INVALID` (услуга не этого бизнеса), `PLAN_BRANCH_INVALID` (филиал не этого бизнеса или выключен); 409 `section_off`, если владелец выключил «Пакеты визитов»; 403 `plan_feature_required` без тарифа; 500 server без текста БД; новая строка всегда is_active=true, biz_id из контекста |

Источники: [route](../../apps/web/src/app/api/dashboard/visit-package-plans/route.ts), [HTTP](../../apps/web/src/lib/visitPackagePlansHttpService.ts), [schema](../../apps/web/src/lib/validation/schemas.ts), [service](../../apps/web/src/lib/visitPackagePlansService.ts).

### PATCH `/api/dashboard/visit-package-plans/[id]`

<!-- api-contract: PATCH /api/dashboard/visit-package-plans/[id] -->

| Часть | Контракт |
| --- | --- |
| Вход | UUID пути; строгая visitPackagePlanPatchSchema: все поля создания необязательны плюс boolean is_active. `price` без поля не меняется, `null` делает план клубной картой для новых продаж |
| Limiter/успех | normal; `data: { plan }` с id,name_ru,is_active,updated_at; пустой patch — `data: { plan_id, updated: false }` |
| Проверки | План после изменения проверяется целиком (сохранённые поля + новые): карта без допустимой скидки — 400 `PLAN_DISCOUNT_REQUIRED`/`PLAN_DISCOUNT_INVALID`; новые service_id/branch_ids — того же бизнеса (`PLAN_SERVICE_INVALID`/`PLAN_BRANCH_INVALID`). Изменение условий и включение требуют включённого раздела (409 `section_off`) и тарифа (403 `plan_feature_required`); выключить план (`is_active: false`) и переименовать можно всегда |
| Ошибки | 409 `business_mismatch`: необязательный заголовок `X-Kezek-Biz-Id` называет не текущий бизнес (ничего не меняется); 409 `section_off`; 400 UUID/schema/условия; 403 тариф; 404 not_found нет плана/другой biz; 500 server |
| Эффект | Изменения действуют только для новых продаж: проданный пакет хранит свои условия (D1, [snapshot](../../supabase/migrations/20261227090000_visit_package_terms.sql)) |

Источники: [route](../../apps/web/src/app/api/dashboard/visit-package-plans/[id]/route.ts), [HTTP](../../apps/web/src/lib/visitPackagePlanPatchHttpService.ts), [schema](../../apps/web/src/lib/validation/schemas.ts), [updateVisitPackagePlan](../../apps/web/src/lib/visitPackagePlansService.ts).

### GET `/api/dashboard/visit-packages`

<!-- api-contract: GET /api/dashboard/visit-packages -->

| Часть | Контракт |
| --- | --- |
| Query | Строгая schema: optional clientId UUID, branchId UUID, status `active`/`expired`/`expired_only`/`used_up`/`cancelled`/`all` (default all). `expired` — всё неактивное (истёкшие, использованные и отменённые), как раньше, для старых клиентов; `expired_only` (с 2026-12-27, фильтр «Истёкшие» сайта) — только истёкшие с оставшимися визитами, не отменённые |
| Limiter/успех | Нет; `data: { packages }` по purchased_at убыванию. Поля: id, client_id, client_name (null — нет имени: страница пишет «Клиент удалён», если client_id null, иначе «Клиент без имени»), plan_id, plan_name_ru/ky/en (как продано), kind (`prepaid`/`discount_card`), discount_type, discount_value, service_id, service_name_ru/ky/en, branch_ids (null — все филиалы), visits_total, remaining_visits, valid_until, purchased_at, created_at, sale_price, payment_method, branch_id, branch_name, sold_by, sold_by_name, status (`active`/`expired`/`used_up`/`cancelled`), refund_preview (сколько вернёт отмена сейчас; 0 у истёкшего — неиспользованные визиты сгорают; null у отменённого), cancelled_at, cancel_reason, cancelled_by_name, refund_amount; устаревшее plan_visit_count |
| Ошибки | 400 validation; 500 server без текста БД |
| Ограничения | Пакеты ограничиваются планами текущего бизнеса. Статус и «сегодня» — в часовом поясе бизнеса. branchId фильтрует в запросе по филиалу продажи (как отчёт по пакетам). Нет пагинации |

Источники: [route](../../apps/web/src/app/api/dashboard/visit-packages/route.ts), [HTTP](../../apps/web/src/lib/visitPackagesHttpService.ts), [schema](../../apps/web/src/lib/validation/schemas.ts), [listVisitPackages](../../apps/web/src/lib/visitPackagesService.ts).

### POST `/api/dashboard/clients/[clientId]/visit-packages`

<!-- api-contract: POST /api/dashboard/clients/[clientId]/visit-packages -->

| Часть | Контракт |
| --- | --- |
| Вход | UUID clientId пути; строгий JSON `{ plan_id: UUID, payment_method?: cash \| card \| transfer, branch_id?: UUID, expected_price?: number \| null, client_phone?: string, client_email?: string }`; заголовок `Idempotency-Key` (UUID) — один на попытку продажи (API-11); после отказа следующая попытка — с новым ключом |
| Правила (SQL `sell_visit_package`, одна транзакция) | Клиент этого бизнеса: есть запись в бизнесе, или пакет бизнеса, или подтверждённый телефон/e-mail из `client_phone`/`client_email` ведёт на этот аккаунт; иначе 404 `PACKAGE_CLIENT_NOT_FOUND` без имени. Филиал: переданный `branch_id` должен быть активным филиалом бизнеса из филиалов плана (400 `PACKAGE_BRANCH_INVALID`); без него (так продают установленные сборки приложения) — единственный филиал плана, иначе единственный активный филиал бизнеса, иначе 400 `PACKAGE_BRANCH_REQUIRED` (с 2026-12-27, [SQL](../../supabase/migrations/20261227090200_visit_package_review_fixes.sql)). `expected_price` (цена, которую видел продавец; null у карты) — другая текущая цена даёт 409 `PACKAGE_PRICE_CHANGED` с `details.price`. Срок — N дней включая день продажи: valid_until = сегодня (по TZ бизнеса) + N − 1. Условия плана копируются в пакет (D1). `client_name` пакета — имя из карточки клиента: профиль, иначе последняя запись с именем, прошлый пакет, список владельца (с 2026-12-25, [SQL](../../supabase/migrations/20261231770000_sold_package_keeps_the_known_name.sql)) |
| Limiter/успех | normal; `data: { package }`: id,client_id,plan_id,remaining_visits,valid_until,purchased_at,created_at,sale_price,payment_method,branch_id,visits_total,kind; повтор того же ключа — `data: { replayed: true, package }` |
| Ошибки | 400 validation/ключ; 400 `PACKAGE_PLAN_INACTIVE`, `PACKAGE_BRANCH_REQUIRED`, `PACKAGE_BRANCH_INVALID`; 403 `plan_feature_required` или не владелец; 404 `PACKAGE_PLAN_NOT_FOUND`, `PACKAGE_CLIENT_NOT_FOUND`; 409 `PACKAGE_PRICE_CHANGED` (`details.price`), `PACKAGE_SALE_REQUEST_REUSED`, `PACKAGE_BUSY` (ожидание блокировки истекло — повторить с новым ключом); 409 `business_mismatch` (заголовок `X-Kezek-Biz-Id` о другом бизнесе); 409 `section_off`, если владелец выключил «Пакеты визитов» (повтор уже прошедшей продажи с тем же ключом отвечает как раньше); 500 без текста БД. Код — в `details.code` |

Название sell не означает онлайн-платёж: продавец принимает оплату в салоне. Источники: [route](../../apps/web/src/app/api/dashboard/clients/[clientId]/visit-packages/route.ts), [HTTP](../../apps/web/src/lib/visitPackagesHttpService.ts), [schema](../../apps/web/src/lib/validation/schemas.ts), [sellVisitPackage](../../apps/web/src/lib/visitPackagesService.ts), [SQL](../../supabase/migrations/20261227090000_visit_package_terms.sql).

### POST `/api/dashboard/visit-packages/[id]/cancel`

<!-- api-contract: POST /api/dashboard/visit-packages/[id]/cancel -->

Отменяет продажу пакета и считает возврат (с 2026-12-27, D2, [FINANCE_RULES «Пакеты визитов»](../FINANCE_RULES.md)). Доступ — Manager wrapper, limiter `normal`; тариф и выключенный раздел не проверяются (N3: бизнес без тарифа всё равно может вернуть деньги за проданные пакеты); SQL `cancel_visit_package_sale` пускает владельца и админа бизнеса.

| Часть | Контракт |
| --- | --- |
| Вход | UUID пакета в пути; строгий JSON `{ reason: string 3–500, request_id: UUID, expected_refund?: number }`; `request_id` — один на попытку отмены |
| Возврат | Считает сервер: предоплата — цена продажи минус стоимость неотменённых списанных визитов; платная карта — round(цена × оставшиеся / всего); бесплатная карта — 0; истёкший пакет (valid_until раньше сегодняшнего дня бизнеса) — 0, неиспользованные визиты сгорают (N8). Метод возврата — метод продажи. Пакет перестаёт действовать (remaining 0), списанные визиты остаются. Отмена отказывает, пока в открытой смене есть строка, которую закрытие оплатит этим пакетом (визит ещё не списан, S5) |
| Успех | `data: { package_id, status: 'cancelled', refund_amount, refund_method, cancelled_at, branch_id, already_cancelled }`; повтор с тем же `request_id` или уже отменённый пакет — `already_cancelled: true` без изменений |
| Ошибки | 409 `business_mismatch` (заголовок `X-Kezek-Biz-Id` о другом бизнесе); 400 schema, `PACKAGE_CANCEL_REASON_REQUIRED`; 403 не владелец; 404 `PACKAGE_NOT_FOUND`; 409 `PACKAGE_REFUND_CHANGED` (`details.refund` — новая сумма), `PACKAGE_CANCEL_REQUEST_REUSED`, `PACKAGE_VISIT_PENDING` («Сначала закройте смену с визитом по этому пакету…»), `PACKAGE_BUSY` (ожидание блокировки 5 с истекло — повторить); 429 limiter; 500 без текста БД |
| Отчёты | Возврат — в кассе дня отмены в филиале продажи (`packageRefunds`, `packageRefundsCash`, ожидаемая касса минус наличный возврат) и в отчёте по пакетам (`refunds`, `refundsList`); продажа остаётся в продажах своего дня |

Источники: [route](../../apps/web/src/app/api/dashboard/visit-packages/[id]/cancel/route.ts), [HTTP](../../apps/web/src/lib/visitPackagesHttpService.ts), [cancelVisitPackage](../../apps/web/src/lib/visitPackagesService.ts), [SQL](../../supabase/migrations/20261227090100_visit_package_cancel_and_reports.sql), [SQL S5/N8](../../supabase/migrations/20261227090200_visit_package_review_fixes.sql).

### GET `/api/me/visit-packages`

<!-- api-contract: GET /api/me/visit-packages -->

| Часть | Контракт |
| --- | --- |
| Доступ/вход | Bearer мобильного приложения или cookie user; query status=all — все пакеты, иначе только активные; limiter отсутствует |
| Успех | `data: { packages }` по valid_until возрастанию: id, plan_id, plan_name_ru/ky/en (как продано), biz_id, biz_name, timezone (IANA бизнеса), branches `[{ id, name }]` или null (все филиалы), service `{ id, name_ru, name_ky, name_en }` или null (любая услуга), kind (`prepaid`/`discount_card`), discount_type, discount_value, remaining_visits, visits_total, valid_until (последний день), purchased_at, created_at, status (`active`/`expired`/`used_up`/`cancelled`), is_active (= status active); устаревшее plan_visit_count |
| Ошибки | 401 auth; 500 server без текста БД |
| Ограничения | client_id всегда user.id; «сегодня» — в часовом поясе бизнеса каждого пакета; без пагинации |

Источники: [route](../../apps/web/src/app/api/me/visit-packages/route.ts), [HTTP](../../apps/web/src/lib/meVisitPackagesHttpService.ts), [service](../../apps/web/src/lib/meVisitPackagesService.ts).
## Клиенты бизнеса (карточка клиента, шаги 1–3)

Только чтение (с 2026-12-28, [SQL](../../supabase/migrations/20261228090000_business_client_card.sql)). Оба маршрута — POST с JSON-телом: ключ клиента может содержать телефон и не должен попадать в URL и логи. Вызывающий — cookie сайта или Bearer приложения; RPC вызывается от имени вызывающего и сама проверяет роль: владелец, admin бизнеса (`user_roles`) или админ платформы (`finance_can_manage_business`, как `dashboard_bookings_page`). Мастер, другой бизнес и клиент получают 403 на список; карточку (шаг 2, [SQL step 2](../../supabase/migrations/20261228100000_business_client_notes.sql)) мастер открывает только для своих клиентов — у которых есть запись к нему не в статусе hold. Ответы плоские `{ ok: true, ... }` с `Cache-Control: private, no-store`; ошибки — общий конверт `{ ok: false, error, message }` без текста БД, сообщения переводятся по `X-Kezek-Locale`/cookie.

Ключ клиента в бизнесе: `a:<uuid аккаунта>` — аккаунт со своими записями в бизнесе (bookings.client_id) или с пакетом этого бизнеса (пакет можно продать аккаунту без записей: такой клиент есть в списке с 0 визитов, в карточке — пакеты и «Потрачено», история пуста; аккаунт, известный бизнесу только по гостевым записям с его телефоном, открывается гостевым ключом) или `p:<E.164>` — гость, `public.normalize_booking_phone(client_phone)`; гость без разборчивого телефона карточки не имеет. Карточка аккаунта забирает гостевые записи этого бизнеса с его **подтверждённым** телефоном (`auth.users.phone` при `phone_confirmed_at`; телефон профиля не используется); такой гостевой ключ в списке не появляется, а карточка по нему открывает аккаунт (`client.key` — канонический ключ). Команда бизнеса (владелец, карточки мастеров, роли owner/admin/staff и их телефоны — правило `private.is_business_team_member`) в список не входит, её карточка — 404.

«Потрачено» (`spent`, сом): сумма строк смен записей клиента — `service_amount` (цена после скидки акции/карты; `discount_amount` — скидка салона, а не деньги клиента) без предоплаченной части (строка «пакет» целиком, иначе `least(package_amount, service_amount)`), чаевые и расходники не входят, запись без строки смены ничего не добавляет; плюс продажи пакетов этого бизнеса клиенту: `sale_price − refund_amount` (отменённая продажа — то, что осталось оплаченным; бесплатная карта — 0). Пакет считается в момент продажи, визиты по нему — нет.

### POST `/api/dashboard/clients`

<!-- api-contract: POST /api/dashboard/clients -->

| Часть | Контракт |
| --- | --- |
| Вход | Строгий JSON `{ bizId: UUID, search?: string ≤100, sort?: lastVisit \| visits \| spent (default lastVisit), limit?: 1..100 (default 30), offset?: 0..100000 }` |
| Поиск | По всей истории бизнеса (без лимита 2000): имя (профиль и имена в записях), телефон от 3 цифр в любом написании (`0555 12` находит и `+996555 12…`), e-mail (записей и подтверждённый аккаунта); `%`/`_` — буквально |
| Сортировка | lastVisit: последний «Выполнено» по убыванию (без визитов — в конце); visits / spent: по убыванию, затем последний визит; при равенстве — первый визит (без записей — в конце), ключ. Страницы не пересекаются |
| Выгрузка | Кнопка «Скачать CSV» на странице «Клиенты» (аудит P14, 21.12.2026) проходит этот же маршрут страницами по 100 с текущими поиском и сортировкой и сохраняет до 3000 строк: имя, телефон, e-mail, первый и последний визит (день по поясу бизнеса), визиты, неявки, отмены, потрачено, активные пакеты ([clientsExport](../../apps/web/src/app/dashboard/clients/clientsExport.ts)). Отдельного маршрута выгрузки нет; файл собирается в браузере |
| Limiter/успех | normal; `{ ok: true, total, items }`; item: `key`, `kind` (`account`/`guest`), `name` (profiles.full_name аккаунта, иначе последнее непустое имя в записях, иначе имя в последнем пакете; null — «Без имени»), `phone` (подтверждённый телефон аккаунта или последний из записей, E.164 когда разбирается; у гостя — E.164 ключа), `email`, `firstVisitAt` (первая запись любого статуса; null у покупателя пакета без записей), `lastVisitAt` (последняя «Выполнено»), `visits` (paid), `noShows`, `cancellations`, `spent`, `activePackages` (остаток > 0, срок не истёк по дню бизнеса, не отменён) |
| Ошибки | 400 validation (тело, `CLIENT_CARD_BAD_SORT`); 401 нет сессии; 403 не руководитель бизнеса; 429 limiter; 500 без текста БД |

Источники: [route](../../apps/web/src/app/api/dashboard/clients/route.ts), [HTTP](../../apps/web/src/lib/clientCard/clientCardHttp.ts), [service](../../apps/web/src/lib/clientCard/clientCardService.ts), [SQL](../../supabase/migrations/20261228090000_business_client_card.sql).

### POST `/api/dashboard/clients/card`

<!-- api-contract: POST /api/dashboard/clients/card -->

| Часть | Контракт |
| --- | --- |
| Вход | Строгий JSON `{ bizId: UUID, key: a:<uuid> \| p:+<8–15 цифр>, historyLimit?: 1..100 (default 50), historyOffset?: 0..100000 }`. Язык названий услуг и пакетов — заголовок `X-Kezek-Locale` (приложение), иначе cookie `kezek_lang` сайта, иначе ru |
| Успех | `{ ok: true, timezone, viewer, client, summary, upcoming, history, historyTotal, packages, notes }`. `viewer` (шаг 2): `{ role: manager \| staff, canSeeMoney, canManageAllNotes, canMerge, canDeleteGuestData }` (шаг 3: canMerge — руководитель; canDeleteGuestData — руководитель и карточка гостя). Шаг 3: `merged` и `suggestions` (у мастера — `[]`), `client.maskedPhone` (только руководителю, «+996 *** 3456») — см. «Склейка карточек». `notes` (шаг 2): заметки бизнеса о клиенте, «Важно» первыми, затем новые, до 200 — как в ответе `notes/create`. `timezone` — IANA бизнеса. `client`: key (канонический), kind, name, phone, email, firstVisitAt. `summary`: lastVisitAt, visits, noShows, cancellations, spent (null для мастера), favoriteStaffName, favoriteServiceName (чаще всего в «Выполнено», при равенстве — более поздний). `upcoming`: hold/confirmed с началом позже сейчас, по возрастанию, без пагинации. `history`: остальное по убыванию начала, страница historyLimit/historyOffset, `historyTotal` — всего. `packages`: активные пакеты этого бизнеса `{ id, planName (как продано, на языке запроса), remaining, total, validUntil (YYYY-MM-DD, последний день) }`; у гостя пусто. `packageSale` (25.12.2026) — можно ли продать пакет прямо из карточки: `ready` — да, `account_needed` — у гостя нет аккаунта, а пакет продаётся на аккаунт, `null` — пакетов в продаже нет, раздел «Пакеты» скрыт, карточку читает мастер, это не первая страница истории или чтение не удалось. Сама продажа — [прежний маршрут](#post-apidashboardclientsclientidvisit-packages). |
| Визит | `{ bookingId, startAt, endAt, status (hold/confirmed/paid/cancelled/no_show; на экране «В ожидании / Подтверждено / Выполнено / Отменено / Не пришёл»), branchName, staffName, services (названия по языку запроса, порядок записи), amount (service_amount строки смены — цена визита после скидки; null без строки, экран пишет «—»; мастеру — только у его визитов, у чужих null и экран сумму не показывает), paidByPackage (строка «пакет», предоплаченная часть > 0 или неотменённое списание пакета), rating (reviews.rating), shiftNote (заметка строки смены) }` |
| Ошибки | 400 validation (тело, формат ключа, `CLIENT_CARD_BAD_KEY`; экраны показывают «Клиент не найден»); 401; 403 не руководитель бизнеса и не мастер этого клиента; 404 ключ не клиент этого бизнеса (нет своих записей и пакетов, у гостя — записей) или член команды; 429; 500 без текста БД |

Визиты без записи (только строка смены) в карточку не попадают. Аналитика: открытие карточки (успешное чтение с `historyOffset` 0) сервер записывает сам — `analytics_events` `client_card_opened` с biz_id, source (web для cookie, mobile для Bearer) и `metadata: { role: owner | admin | manager | platform_admin | staff }` (staff — мастер, по `viewer.role` ответа), без client_id и данных клиента; «Показать ещё» и ошибки не пишутся, сбой записи карточку не ломает. Клиенты событие не отправляют. Источники: [route](../../apps/web/src/app/api/dashboard/clients/card/route.ts), [HTTP](../../apps/web/src/lib/clientCard/clientCardHttp.ts), [service](../../apps/web/src/lib/clientCard/clientCardService.ts), [SQL](../../supabase/migrations/20261228090000_business_client_card.sql).

### Заметки о клиенте (шаг 2)

Заметки — общие для бизнеса тексты о клиенте (1..1000 символов после обрезки пробелов, без сведений о здоровье — предупреждение на экране), с отметкой «Важно» (`pinned`) и необязательной привязкой к визиту этого клиента. Пишут руководители бизнеса и мастера клиента (по правилу карточки); мастер меняет и удаляет только свои заметки, руководитель — любые. Удаление мягкое. Каждое действие пишется в журнал `business_client_audit` (только добавление; руководителю — «Журнал изменений»). Тексты в журнале и удалённые заметки хранятся год, потом остаётся только кто, что и когда ([сроки](../../DATA_RETENTION.md)). Заметка: `{ id, body, pinned, bookingId, createdAt, updatedAt, edited, author: { name, isMe }, canEdit, canDelete }`; `updatedAt` — строка с микросекундами, её надо вернуть в `expectedUpdatedAt` без изменений. При удалении аккаунта клиента его заметки удаляются, а журнал обезличивается (тексты стираются, остаётся факт `card_anonymized`); то же при удалении человека платформой (`/admin/users`), а для гостя — когда его гостевые записи удалены 7-летней очисткой. Таблицы закрыты для клиентов Supabase, только RPC ([SQL step 2](../../supabase/migrations/20261228100000_business_client_notes.sql)). Отказы 4xx несут код SQL дважды — в `code` верхнего уровня и в `details.code` (`{ ok: false, error, message, code, details: { code } }`); 500 — общий конверт без кода и без текста БД. Текст заметки не попадает в логи, Sentry и аналитику.

### POST `/api/dashboard/clients/notes/create`

<!-- api-contract: POST /api/dashboard/clients/notes/create -->

| Часть | Контракт |
| --- | --- |
| Вход | Строгий JSON `{ bizId: UUID, key: a:<uuid> \| p:+E.164, body: string, pinned?: boolean (default false), bookingId?: UUID \| null }` |
| Успех | `{ ok: true, note }` |
| Ошибки | 400 `CLIENT_NOTE_BAD_BODY` (пусто или > 1000), `CLIENT_NOTE_BAD_BOOKING` (визит не этого клиента), validation (тело, `CLIENT_CARD_BAD_KEY`); 401; 403 `CLIENT_CARD_FORBIDDEN`; 404 `CLIENT_CARD_NOT_FOUND`; 429; 500 |

Источники: [route](../../apps/web/src/app/api/dashboard/clients/notes/create/route.ts), [HTTP](../../apps/web/src/lib/clientCard/clientCardHttp.ts), [service](../../apps/web/src/lib/clientCard/clientNotesService.ts), [SQL step 2](../../supabase/migrations/20261228100000_business_client_notes.sql).

### POST `/api/dashboard/clients/notes/update`

<!-- api-contract: POST /api/dashboard/clients/notes/update -->

| Часть | Контракт |
| --- | --- |
| Вход | Строгий JSON `{ bizId: UUID, noteId: UUID, body: string, pinned: boolean, expectedUpdatedAt: ISO-время из заметки }` |
| Успех | `{ ok: true, note }`; без изменений — та же заметка, запись в журнал не добавляется |
| Ошибки | 409 `CLIENT_NOTE_CONFLICT` (заметку изменили после `expectedUpdatedAt`: экран сохраняет набранный текст и предлагает «Обновить»); 400 `CLIENT_NOTE_BAD_BODY`, validation; 401; 403 `CLIENT_NOTE_FORBIDDEN` (чужая заметка мастера); 404 `CLIENT_NOTE_NOT_FOUND` (удалена или другого бизнеса); 429; 500 |

Источники: [route](../../apps/web/src/app/api/dashboard/clients/notes/update/route.ts), [HTTP](../../apps/web/src/lib/clientCard/clientCardHttp.ts), [service](../../apps/web/src/lib/clientCard/clientNotesService.ts), [SQL step 2](../../supabase/migrations/20261228100000_business_client_notes.sql).

### POST `/api/dashboard/clients/notes/delete`

<!-- api-contract: POST /api/dashboard/clients/notes/delete -->

| Часть | Контракт |
| --- | --- |
| Вход | Строгий JSON `{ bizId: UUID, noteId: UUID }` |
| Успех | `{ ok: true }` (мягкое удаление, запись `note_deleted` в журнале) |
| Ошибки | 400 validation; 401; 403 `CLIENT_NOTE_FORBIDDEN`; 404 `CLIENT_NOTE_NOT_FOUND`; 429; 500 |

Источники: [route](../../apps/web/src/app/api/dashboard/clients/notes/delete/route.ts), [HTTP](../../apps/web/src/lib/clientCard/clientCardHttp.ts), [service](../../apps/web/src/lib/clientCard/clientNotesService.ts), [SQL step 2](../../supabase/migrations/20261228100000_business_client_notes.sql).

### POST `/api/dashboard/clients/pinned`

<!-- api-contract: POST /api/dashboard/clients/pinned -->

| Часть | Контракт |
| --- | --- |
| Вход | Строгий JSON `{ bizId: UUID, bookingIds: UUID[1..200] }` (повторы схлопываются) — записи видимой страницы списка или календаря |
| Успех | `{ ok: true, items: [{ bookingId, notes: [{ id, body }] }] }` — только записи, у клиента которых есть заметка «Важно» (новые первыми); значок в списке, текст — в деталях записи и карточке. Руководителю — любые записи бизнеса, мастеру — только свои и не в статусе hold (как правило карточки: hold не открывает клиента); остальные записи молча пропускаются |
| Ошибки | 400 `CLIENT_CARD_BAD_BOOKINGS`; 401; 403 `CLIENT_CARD_FORBIDDEN` (не команда бизнеса); 429; 500. Экраны при ошибке просто не показывают значки |

Источники: [route](../../apps/web/src/app/api/dashboard/clients/pinned/route.ts), [HTTP](../../apps/web/src/lib/clientCard/clientCardHttp.ts), [service](../../apps/web/src/lib/clientCard/clientNotesService.ts), [SQL step 2](../../supabase/migrations/20261228100000_business_client_notes.sql).

### POST `/api/dashboard/clients/audit`

<!-- api-contract: POST /api/dashboard/clients/audit -->

| Часть | Контракт |
| --- | --- |
| Вход | Строгий JSON `{ bizId: UUID, key: a:<uuid> \| p:+E.164, limit?: 1..100 (default 50), offset?: 0..100000 }` |
| Успех | `{ ok: true, total, items: [{ action: note_created \| note_edited \| note_deleted \| card_anonymized \| card_merged \| card_unmerged \| guest_data_deleted, at, actorName, beforeBody, afterBody, beforePinned, afterPinned, otherKind, otherMaskedPhone }] }`, новые первыми, включая строки карточек, склеенных с этой; у `card_anonymized`, `guest_data_deleted` и обезличенных строк тексты и телефон null; `otherKind` (account/guest) и `otherMaskedPhone` — вторая карточка склейки/разъединения |
| Ошибки | 400 validation, `CLIENT_CARD_BAD_KEY`; 401; 403 `CLIENT_CARD_FORBIDDEN` (только владелец, admin, админ платформы — не мастер); 404 `CLIENT_CARD_NOT_FOUND`; 429; 500 |

Источники: [route](../../apps/web/src/app/api/dashboard/clients/audit/route.ts), [HTTP](../../apps/web/src/lib/clientCard/clientCardHttp.ts), [service](../../apps/web/src/lib/clientCard/clientNotesService.ts), [SQL step 2](../../supabase/migrations/20261228100000_business_client_notes.sql).

### Склейка карточек и удаление данных гостя (шаг 3)

Руководитель бизнеса (владелец, admin, админ платформы; мастер — никогда) склеивает **гостевую** карточку (`p:`) с другой карточкой — аккаунтом или другим гостем — и разъединяет её ([SQL step 3](../../supabase/migrations/20261228110000_business_client_merge.sql)). Два аккаунта не склеиваются, цепочек нет: источник не склеен и в него ничего не вклеено, цель не склеена; оба ключа ищутся в этом бизнесе. Склеенное — один клиент везде: в карточке корня — записи, визиты, деньги, заметки, «Важно» и оценки корня и всех вклеенных телефонов; в списке только корень (поиск по вклеенному телефону находит корень); вклеенный ключ открывает корень (`client.key` — ключ корня); мастер с записью на вклеенный телефон открывает корень; «Важно» записи вклеенного телефона — заметки корня. Новые заметки пишутся на корень; при разъединении источник забирает свои записи и заметки, написанные на нём до склейки. Склейка и разъединение пишут в журнал `card_merged` / `card_unmerged` на обе карточки (с видом и маской телефона второй).

В ответе `card` руководителю: `merged: [{ key (p:… вклеенной карточки — для «Разъединить»), kind: guest, maskedPhone, mergedAt, mergedByName }]` и `suggestions` «Возможно, тот же клиент» — до 5 других корней с тем же нормализованным именем (регистр, лишние пробелы, «ё» = «е»; пустые имена и метки удалённых не сравниваются): `[{ key, kind, name, maskedPhone, visits, lastVisitAt }]`. Направление «Склеить» из подсказки: гость уходит в аккаунт (аккаунт + гость: source — гостевая карточка); из двух гостей подсказанная карточка вклеивается в открытую (source = подсказка, target = открытая). Подсказки, которые нельзя склеить (два аккаунта, источник с вклеенными), не показываются. Действия видны только при `viewer.canMerge` / `viewer.canDeleteGuestData`.

Удаление данных гостя (по его просьбе; только корневая гостевая карточка; необратимо; подтверждение — последние 4 цифры телефона корня): в этом бизнесе для телефона корня и всех вклеенных — у записей имя заменяется меткой удалённого клиента (экраны пишут «Удалённый клиент»), телефон и e-mail стираются; у их отзывов стирается телефон автора (оценка и текст остаются); у билетов живой очереди стирается телефон; у строк смен этих записей — набранное имя (деньги и визиты остаются, закрытые смены тоже); заметки удаляются, карточки обезличиваются, в журнал — одна строка `guest_data_deleted` без текстов и телефона. Повтор для ключа, данных которого уже нет, отвечает нулями. Другие бизнесы не затрагиваются.

### POST `/api/dashboard/clients/merge`

<!-- api-contract: POST /api/dashboard/clients/merge -->

| Часть | Контракт |
| --- | --- |
| Вход | Строгий JSON `{ bizId: UUID, sourceKey: a:<uuid> \| p:+E.164, targetKey: то же }`; источник-аккаунт с целью-гостем разворачивается (гость всегда уходит в другую карточку) |
| Успех | `{ ok: true, rootKey }` — ключ карточки, которую открыть после склейки |
| Ошибки | 400 validation, `CLIENT_CARD_BAD_KEY`; 401; 403 `CLIENT_MERGE_FORBIDDEN` (не руководитель бизнеса); 409 `CLIENT_MERGE_INVALID` с `details.reason`: `same_card` \| `account_pair` \| `source_merged` \| `source_has_children` \| `target_merged` \| `not_found`; 429; 500 без текста БД |

Источники: [route](../../apps/web/src/app/api/dashboard/clients/merge/route.ts), [HTTP](../../apps/web/src/lib/clientCard/clientCardHttp.ts), [service](../../apps/web/src/lib/clientCard/clientMergeService.ts), [SQL step 3](../../supabase/migrations/20261228110000_business_client_merge.sql).

### POST `/api/dashboard/clients/unmerge`

<!-- api-contract: POST /api/dashboard/clients/unmerge -->

| Часть | Контракт |
| --- | --- |
| Вход | Строгий JSON `{ bizId: UUID, key: p:+E.164 }` — ключ вклеенной карточки (`merged[].key`) |
| Успех | `{ ok: true, rootKey }` — корень, из которого её вынули |
| Ошибки | 400 validation, `CLIENT_CARD_BAD_KEY` (не гостевой ключ); 401; 403 `CLIENT_MERGE_FORBIDDEN`; 409 `CLIENT_MERGE_INVALID` (`details.reason: not_found` — карточка не склеена); 429; 500 |

Источники: [route](../../apps/web/src/app/api/dashboard/clients/unmerge/route.ts), [HTTP](../../apps/web/src/lib/clientCard/clientCardHttp.ts), [service](../../apps/web/src/lib/clientCard/clientMergeService.ts), [SQL step 3](../../supabase/migrations/20261228110000_business_client_merge.sql).

### POST `/api/dashboard/clients/delete-guest-data`

<!-- api-contract: POST /api/dashboard/clients/delete-guest-data -->

| Часть | Контракт |
| --- | --- |
| Вход | Строгий JSON `{ bizId: UUID, key: a:<uuid> \| p:+E.164, confirmLast4: 4 цифры (пробелы по краям обрезаются) }`; вклеенный ключ ведёт к корню, подтверждают цифры телефона корня |
| Успех | `{ ok: true, bookings, reviews, queue, notes }` — сколько записей, отзывов, билетов очереди изменено и заметок удалено. Кроме того (без счётчиков): у неотправленных уведомлений этих записей удаляются подготовленные тексты (событие в очереди — `obsolete`), удаляются ссылки на отзыв и на «пора вернуться». Остаются: журнал финансовых операций смен (бухгалтерская запись, прежний текст), списки «больше не присылать» (выбор самого человека) |
| Ошибки | 400 validation; 400 `CLIENT_DELETE_CONFIRM_MISMATCH` (не 4 цифры или не совпадают); 401; 403 `CLIENT_CARD_FORBIDDEN` (не руководитель); 404 `CLIENT_CARD_NOT_FOUND`; 409 `CLIENT_DELETE_NOT_GUEST` (корень — аккаунт: его данные удаляются с аккаунтом); 409 `CLIENT_DELETE_HAS_UPCOMING` (у гостя — корня или вклеенного номера — есть предстоящая запись в этом бизнесе: в ожидании или подтверждена, начало в будущем; сначала отменить); 429; 500 |

Источники: [route](../../apps/web/src/app/api/dashboard/clients/delete-guest-data/route.ts), [HTTP](../../apps/web/src/lib/clientCard/clientCardHttp.ts), [service](../../apps/web/src/lib/clientCard/clientMergeService.ts), [SQL step 3](../../supabase/migrations/20261228110000_business_client_merge.sql), [строки смен](../../supabase/migrations/20261228105900_client_erasure_shift_triggers.sql).

### POST `/api/dashboard/clients/import`

<!-- api-contract: POST /api/dashboard/clients/import -->

«Клиенты» → «Загрузить из файла» (аудит P14, 22.12.2026; приложение — со следующей сборкой). Файл CSV читает само устройство общим кодом ([clientImport](../../packages/shared-client/src/clientImport.ts): UTF-8, windows-1251 и UTF-16; «;», «,» или табуляция; до 2 МБ), на сервер уходят только имена и телефоны. Приложение удаляет свою временную копию файла сразу после чтения. Сначала клиент спрашивает счётчики (`apply: false`), после подтверждения владельца — тот же запрос с `apply: true`.

| Часть | Контракт |
| --- | --- |
| Вход | Строгий JSON `{ bizId: UUID, rows: [{ name: string ≤120, phone: string 1..60 }] (1..3000), apply: boolean }` |
| Успех | `{ ok: true, total, added, existing, duplicates, invalid, team }`: новые; уже клиенты этого бизнеса (гостевая запись, аккаунт-клиент с этим подтверждённым телефоном, загруженная или склеенная карточка — не меняются); повторы телефона в файле; без телефона; номера команды (пропускаются). При `apply: false` ничего не пишется. Повторная загрузка того же файла добавляет 0 |
| Результат | Гостевая карточка (`business_clients.imported_name`, `imported_at`): видна в списке, поиске, «Из базы», склейке и подсказках с 0 визитов ещё до первой записи; имя из записи важнее имени из файла. Мастер её не видит, пока клиент не записан к нему. Сообщений клиентам нет. Ответ не говорит, есть ли у номера аккаунт Kelchi |
| Один клиент | «Клиенты» → «Добавить клиента» (25.12.2026; приложение — со следующей сборкой) шлёт сюда одну строку сразу с `apply: true`. Что ответить человеку — добавлен, номер уже есть в «Клиентах», это номер команды, номер неполный — решает общий `clientAddOutcome` ([clientImport](../../packages/shared-client/src/clientImport.ts)) |
| Удаление | «Удалить данные клиента», удаление аккаунта с этим телефоном и задание хранения (через 2555 дней после загрузки, если записей нет) стирают имя и телефон. После удаления старый файл добавит человека снова: его строку нужно убрать и из файла |
| Ошибки | 400 `CLIENT_IMPORT_BAD_ROWS`; 401; 403 `CLIENT_CARD_FORBIDDEN` (не владелец); 409 `CLIENT_IMPORT_LIMIT` (больше 20 000 загруженных карточек у бизнеса); 429 normal; 500 без текста БД. Имена и телефоны не логируются |

Источники: [route](../../apps/web/src/app/api/dashboard/clients/import/route.ts), [HTTP](../../apps/web/src/lib/clientCard/clientCardHttp.ts), [service](../../apps/web/src/lib/clientCard/clientMergeService.ts), [SQL](../../supabase/migrations/20261231580000_business_clients_import.sql).

### POST `/api/dashboard/clients/lookup`

<!-- api-contract: POST /api/dashboard/clients/lookup -->

| Часть | Контракт |
| --- | --- |
| Вход | Строгий JSON `{ bizId: UUID, q: string ≤100 }`; меньше 2 символов после обрезки — пустой ответ без запроса к БД |
| Поиск | Клиенты бизнеса — тот же поиск, что `POST /api/dashboard/clients` (имя, телефон в любом написании, e-mail; склеенные — корнем), до 20, по последнему визиту. Если `q` — полный телефон (9–15 цифр; `0XXX…` — киргизский) или e-mail, добавляется аккаунт платформы с этим **подтверждённым** контактом (`find_accounts_by_contact`), если его ещё нет в списке; команда бизнеса (мастера, владелец) не предлагается |
| Успех | `{ ok: true, items: [{ key, kind, name, phone, email, visits, lastVisitAt, accountId, isClient }] }`. Клиент бизнеса: `isClient: true`, `key` — ключ карточки, `accountId` — из `a:`-ключа, у гостя null. Аккаунт, ещё не клиент бизнеса: `isClient: false`, `key: null` (карточки нет — «Открыть карточку» не показывать), `visits: 0`, из контактов — только набранный (он подтверждён: живая очередь принимает аккаунт с ним, 20261214090000) |
| Ошибки | 400 validation; 401; 403 `CLIENT_CARD_FORBIDDEN` (не руководитель); 429; 500 |

На ресепшене: гость заполняет имя и телефон новой записи, аккаунт — выбирается как клиент; в живой очереди аккаунт уходит с `client_id` и телефоном (иначе e-mail) из ответа. Источники: [route](../../apps/web/src/app/api/dashboard/clients/lookup/route.ts), [HTTP](../../apps/web/src/lib/clientCard/clientCardHttp.ts), [service](../../apps/web/src/lib/clientCard/clientMergeService.ts), [SQL step 3](../../supabase/migrations/20261228110000_business_client_merge.sql).
## Заявки на бизнес и роли

### GET `/api/business-applications`

<!-- api-contract: GET /api/business-applications -->

| Часть | Контракт |
| --- | --- |
| Доступ/вход | Вошедший пользователь (cookie на сайте, Bearer в приложении); query не читается; limiter отсутствует |
| Чтение | Service client, всегда фильтр `applicant_user_id = user.id`; последняя заявка по created_at. Чужие заявки не возвращаются |
| Успех | `{ ok: true, application }`; application = null, если заявок нет, иначе id, status (`pending` для new/contacted, `approved`, `rejected`), created_at, reviewed_at, business_name, category (slug или предложенное название), rejection_reason (review_note модератора, только для rejected), business `{ id, slug }` после одобрения или null |
| Ошибки | Обёртка withErrorHandler `{ ok:false, error, message }`: 401 auth; 503 service_unavailable без service key; 500 internal с общим текстом загрузки — сырой текст БД не возвращается |

Используется страницей `/business/apply` и экраном приложения BusinessApplyScreen: на рассмотрении форма скрыта, после одобрения — кнопка в кабинет, после отклонения — причина и новая заявка. Источники: [route](../../apps/web/src/app/api/business-applications/route.ts), [readMyLatestBusinessApplication](../../apps/web/src/lib/businessApplicationService.ts).

Эти маршруты используют собственные плоские Response.json, а не общую data-обёртку. `message`/`code` ниже — поля их ответа. Стандартный limiter формирует свой 429 отдельно. Явная проверка авторизации использует cookie user; создание сессии/первый auth.getUser находятся вне части локальных catch, поэтому единый JSON для всех неожиданных исключений не установлен.

### POST `/api/business-applications`

<!-- api-contract: POST /api/business-applications -->

| Часть | Контракт |
| --- | --- |
| Доступ | Вошедший пользователь; без него 401, code auth_required |
| Body | Обязательные contact_name, business_name, phone; email необязателен (телефон — обязательный контакт: по нему связывается команда и считаются лимиты дублей), при наличии проверяется regex; optional category, comment, instagram, two_gis, google_maps, yandex_maps. Поле website используется как honeypot, не как публичный сайт |
| Нормализация | Текст trim и обрезка: имя120, бизнес180, телефон40, email254, категория120, комментарий2000; телефон нормализуется в E.164, email lowercase, пустой email сохраняется как null. Instagram: `@handle`, `handle` или `instagram.com/handle` → `https://instagram.com/handle`; 2GIS: ссылка с протоколом или без. Прочий текст из Instagram/2GIS не попадает в directory_links, а дописывается в comment строкой `Instagram: …` / `2GIS: …` для модератора. Google/Яндекс Карты — только HTTP/HTTPS, неверные игнорируются; длина до500 |
| Limiter | [applicationSubmissionLimits](../../apps/web/src/lib/applicationSubmissionLimits.ts), общий Upstash limiter после проверки входа: аккаунт — **3/час и 5/24 ч**; адрес клиента (RATE_LIMIT_TRUSTED_IP_HEADER) — 30/час и 100/24 ч на оба маршрута заявок вместе. Превышение — 429 `rate_limited` с Retry-After и сообщением о минутах ожидания (ru/ky/en); без Redis или доверенного адреса в production — 503 service_unavailable. Тело больше 16 КБ — 413 `payload_too_large` |
| Успех | Плоский `{ ok: true, id }`; id может быть null, в частности при сработавшем honeypot, когда вставки нет |
| Ошибки | 400 invalid_request (не JSON-объект)/required_fields/invalid_email; 409 business_exists/recent_duplicate/pending_duplicate; 413 payload_too_large; 429 rate_limited; policy-ошибки ниже; 503 service_unavailable при отсутствии service key или limiter; 500 unexpected_error для иных сбоев |

Проверяет кандидатов существующего бизнеса по slug prefix (до25) и нормализованному имени; recent duplicate — номер телефона, последние24 часа, статус new/contacted. Создаёт `business_registration_applications`, **не сам бизнес**. Имя и телефон из заявки попадают в профиль заявителя, но только туда, где там пусто ([profileContactFill](../../apps/web/src/lib/profileContactFill.ts)); сбой этого шага заявку не отменяет. Затем отдельно пытается отправить уведомления; ошибки уведомления логируются, 200 не доказывает доставку. Email из формы — только контакт для модератора: письмо заявителю уходит лишь на подтверждённый адрес его аккаунта ([OPERATIONS](../OPERATIONS.md#письма-только-на-подтверждённые-адреса)). Прикладные policy-коды, полученные из БД, отображаются через [applicationPolicy](../../apps/web/src/lib/applicationPolicy.ts): blocked→403; active_limit/monthly_limit/cooldown_*→429; business_exists/pending_duplicate/owner_cannot_be_staff→409; owner_evidence_required/unsupported_role→400. Наличие mapper не доказывает, что все соответствующие triggers установлены.

Источники: [route](../../apps/web/src/app/api/business-applications/route.ts), [BusinessApplicationInput и submitBusinessApplication](../../apps/web/src/lib/businessApplicationService.ts), [уведомления](../../apps/web/src/lib/businessRoleApplicationNotificationService.ts).

### GET `/api/business-role-applications`

<!-- api-contract: GET /api/business-role-applications -->

| Часть | Контракт |
| --- | --- |
| Доступ/вход | Cookie user; обязательный query requested_role=owner или staff; limiter отсутствует |
| Успех | Плоский `{ ok: true, items }`; pending-заявки текущего applicant, created_at убывает; id,biz_id,requested_role,status,created_at,businesses(name,slug) |
| Ошибки | 401 message auth; 400 неверная роль или ошибка запроса; 503 при исключении внутри чтения/admin client |
| Ограничения | Нет пагинации и истории обработанных заявок; другие query не читаются |

Источник: [route с полной реализацией](../../apps/web/src/app/api/business-role-applications/route.ts).

### POST `/api/business-role-applications`

<!-- api-contract: POST /api/business-role-applications -->

| Часть | Контракт |
| --- | --- |
| Доступ | Cookie user; заявитель и его контакты берутся с сервера из profiles/auth, не из body |
| Body | JSON-объект; biz_id — UUID, requested_role только owner/staff; optional message trim до2000; evidence_links с instagram/two_gis/google_maps/yandex_maps, только HTTP/HTTPS до500 символов |
| Проверки | Для owner требуется message >=20 символов **либо** хотя бы одна корректная ссылка. Бизнес должен быть is_approved. Проверяются существующая роль и pending-дубликат |
| Limiter | [applicationSubmissionLimits](../../apps/web/src/lib/applicationSubmissionLimits.ts), общий Upstash limiter после проверки входа: аккаунт — **10/час и 20/24 ч**; адрес клиента (RATE_LIMIT_TRUSTED_IP_HEADER) — 30/час и 100/24 ч на оба маршрута заявок вместе. Превышение — 429 `rate_limited` с Retry-After и сообщением о минутах ожидания (ru/ky/en); без Redis или доверенного адреса в production — 503 service_unavailable. Тело больше 16 КБ — 413 `payload_too_large` |
| Успех | Плоский `{ ok: true, id }`; создаётся pending-заявка, роль автоматически не выдаётся |
| Ошибки | 401 auth_required; 400 неверный JSON/invalid_input (в том числе biz_id не UUID)/unsupported_role/owner_evidence_required/role_not_found; 404 business_not_found; 409 already_has_role/pending_duplicate; 413 payload_too_large; 429 rate_limited; policy-коды как выше (active_limit: не больше 3 pending owner- и 5 staff-заявок); 503 service_unavailable при брошенном исключении service или недоступном limiter |

biz_id не в формате UUID отклоняется 400 invalid_input до запросов к БД. После сохранения отдельно пытаются уведомить получателей owner/staff-ветки; результат отправки не является условием успеха. Источники: [route](../../apps/web/src/app/api/business-role-applications/route.ts), [submitBusinessRoleApplication, identity и нормализация](../../apps/web/src/lib/businessRoleApplicationService.ts), [policy mapping](../../apps/web/src/lib/applicationPolicy.ts), [уведомления](../../apps/web/src/lib/businessRoleApplicationNotificationService.ts).

### DELETE `/api/business-role-applications/[id]`

<!-- api-contract: DELETE /api/business-role-applications/[id] -->

| Часть | Контракт |
| --- | --- |
| Доступ/вход | Cookie user; required ID пути без UUID-validator; body/query не читаются; limiter отсутствует |
| Успех | Только ok; вызывает cancel_business_role_application с ID заявки и user.id |
| Ошибки | 401 нет user; 503 нет admin client; 400 ошибка lookup/RPC; 404 заявка отсутствует или чужой applicant; 409 уже не pending/ложный результат RPC |
| Ограничения | Это отмена заявки, не обещание физического удаления. Обработка конкурентного перехода делегирована RPC; route повторно учитывает его результат. Общего catch для всех исключений нет |

Источник: [route с проверками и RPC-вызовом](../../apps/web/src/app/api/business-role-applications/[id]/route.ts).

## Обработка заявок и администраторы филиала

### GET `/dashboard/api/role-applications`

<!-- api-contract: GET /dashboard/api/role-applications -->

| Часть | Контракт |
| --- | --- |
| Доступ/вход | Manager direct; query не читается; limiter отсутствует |
| Успех | Плоский `{ ok: true, items, branches }`; до100 staff-заявок текущего бизнеса по created_at убыванию, все статусы; активные филиалы |
| Поля items | id,applicant_user_id,biz_id,requested_role,status,applicant_name/email/phone,message,evidence_links,prior_submission_count,risk_flags,created_at,reviewed_at,review_note,active_block_id |
| Ошибки/ограничения | 400 с message ошибки при запросе заявок/филиалов/блокировок; без сессии или роли — 401/403 через `withErrorHandler` (раньше брошенная ошибка давала пустой 500), прочие исключения — 500 `internal`. active_block_id выбирается из действующих unreleased блокировок staff данного бизнеса; отсутствие page/cursor ограничивает историю100 строками |

Это чтение, owner-only проверка выполняется у изменения статуса ниже. Источник: [route с полной реализацией](../../apps/web/src/app/dashboard/api/role-applications/route.ts).

### POST `/dashboard/api/role-applications/[id]/status`

<!-- api-contract: POST /dashboard/api/role-applications/[id]/status -->

| Часть | Контракт |
| --- | --- |
| Доступ | Manager direct плюс **owner** текущего бизнеса через owner_id/owner-role; заявка обязана быть в этом бизнесе и requested_role=staff |
| Вход | Required ID пути; JSON action approve/reject/unblock; optional note, branch_id, is_active, block_days, block_id. Строгой schema нет |
| approve | branch_id непустая строка обязательна; is_active считается true, кроме точного false; вызывает approve_staff_application, затем legacy-инициализацию расписания и уведомление |
| reject | note trim до1000; block_days только число0/7/30/90, иначе0; pending проверяется service, затем reject_application_with_policy |
| unblock | block_id должен принадлежать applicant/бизнесу/staff-kind данной заявки; вызывает release_application_submission_block |
| Успех | approve: плоские ok,staff_id,schedule_initialized,schedule_days_created,schedule_error; reject/unblock: только ok |
| Ошибки | 400 JSON/action/филиал/часть DB-RPC ошибок; 403 не owner/не staff-заявка; 404 нет заявки/чужой бизнес/блокировка; 409 уже обработано/конфликт RPC/блок снят; 500 при отсутствующей staff-роли или неполном RPC-результате |

В route нет limiter; брошенные исключения (включая отсутствие сессии) обрабатывает `withErrorHandler`: 401/403 для auth/forbidden, иначе 500 `internal`. Explicit scheduling пропускает создание legacy-расписания. RPC успех и дальнейшие расписание/уведомления — разные шаги; ответ с schedule_error не означает откат одобрения, доставка уведомления не гарантируется. Полный mapper approve-ошибок — в service.

Источники: [route](../../apps/web/src/app/dashboard/api/role-applications/[id]/status/route.ts), [approveStaffApplication/isBusinessOwner](../../apps/web/src/lib/staffApplicationApprovalService.ts), [rejectBusinessRoleApplication](../../apps/web/src/lib/businessRoleApplicationService.ts), [reject/unblock RPC helpers](../../apps/web/src/lib/applicationPolicy.ts), [уведомления](../../apps/web/src/lib/businessRoleApplicationNotificationService.ts).

## Живая очередь: ресепшен

Салонная часть очереди ([WALK_IN_QUEUE](../WALK_IN_QUEUE.md) §10). Доступ: сайт — cookie и текущий бизнес (`getBizContextForManagers`): цель из другого бизнеса — 404; приложение — Bearer и `managerAccessToBusiness` по бизнесу цели (иначе 403); затем SQL `_internal_booking_actor_allowed` (владелец, админ, админ филиала). Limiter — route `normal`; у `GET /api/dashboard/queue` счёт в памяти сервера: открытая страница спрашивает раз в 15 секунд. Команда «Позвать» сразу после коммита отправляет «Мастер готов» клиенту (push, иначе Telegram) тем же кодом worker, если включён `BOOKING_NOTIFICATION_WORKER_ENABLED`; что не ушло, отправит cron. Ошибки очереди (`server.queue.*`, на языке запроса): 403 `walk_in_disabled`, `walk_in_blocked`, `walk_in_too_far` (`details: { distance_m, radius_m }`, расстояние округлено до 50 м), `forbidden`; 409 `walk_in_full`, `walk_in_no_time_today`, `walk_in_wait_too_long`, `walk_in_shift_not_open`, `walk_in_service_not_performed`, `walk_in_not_working_today`, `walk_in_staff_unavailable`, `walk_in_no_staff_available`, `walk_in_already_queued`, `walk_in_request_conflict`, `walk_in_invalid_transition`, `walk_in_queue_empty`; 429 `walk_in_daily_limit` и limiter; 400 `validation`, `location_required`, `location_imprecise`; 404 `not_found`; 503 `service_unavailable` (блокировка, повторить); 500 `internal` (текст БД наружу не выходит, причина — в Sentry).

**Талон (`entry`) для салона:** `id, status, close_reason, booking_id, biz_id, branch_id, staff_id, queue_day, start_at, end_at, eta_start, position, people_ahead, joined_at, called_at, serving_at, closed_at, services[]{id,name_ru,name_ky,name_en,duration_min}, origin, call_count, client_id, booking_status, client_name, client_phone` и план дня (с 20261231690000):

| Поле | Смысл |
| --- | --- |
| `booked_ahead` | Сколько записей на время ещё не началось и стоит раньше этого места. Только у ждущего, который сегодня успевает; иначе `null` |
| `fits_today` | `false` — до конца рабочего дня визит уже не помещается |
| `delay_min` | На сколько минут задерживается мастер. Только у ждущего |
| `master_free` | Мастер свободен, и время этого места уже пришло: никого не позвали и не принимают, записи на время сейчас нет, в том числе во втором бизнесе. Только у ждущего |
| `return_until` | До какого времени работает `return`; вернуть нельзя — `null` |
| `later_booking` | Запись этого же клиента на время позже сегодня в этом бизнесе: `{ id, start_at, staff_name }` или `null` |
| `off_calendar` | Визит идёт поверх чужого времени или после конца рабочего дня |
| `gets_messages` | Дойдёт ли до клиента «подходите»: `false` — ни приложения с уведомлениями, ни Telegram, его зовут голосом или по телефону. Не ждёт и не позван — `null`. Каким способом дойдёт, салону не говорится |

**Ответ команды:** `data: { entry, changed, moved, conflict, over_hours, finished, released }`. Любая команда сначала меняет талон, потом заново расставляет всех, кто ждёт этого мастера.

| Поле | Смысл |
| --- | --- |
| `changed` | `false` — переход уже был, повтор безопасен |
| `moved` | Запись талона стоит на другом времени, чем до команды |
| `conflict` | После `call` и `start`: запись, поверх времени которой идёт визит: `{ booking_id, start_at, end_at, status, walk_in, kind, client_name }` или `null`. `kind` — `current` (её время уже идёт) или `upcoming`; `status` — `confirmed` или `paid` (клиент уже пришёл, спрашивать нечего); `client_name` — `null` у записи другого филиала; `walk_in: true` — это другой визит из очереди. Команда из-за неё не отказывает |
| `over_hours` | Визит закончится после рабочего дня мастера |
| `finished` | Id талонов, визиты которых закончила эта команда |
| `released` | Всегда `false`, поле оставлено для установленных версий приложения |

### GET `/api/dashboard/queue`

<!-- api-contract: GET /api/dashboard/queue -->

| Часть | Контракт |
| --- | --- |
| Вход | query strict `branch_id` |
| Успех | `data: { queue_day, settings, staff[] }`. `settings` — `mode, max_waiting, max_wait_min, call_timeout_min, join_radius_m, requires_shift, shifts` (`shifts: false` — раздел «Финансы» выключен, смен нет). `staff[]` — `staff_id, name, working_today, accepts, shift, delay_min, day_end, bookings[], recent[], entries[]`: мастера, которые сегодня работают в филиале и принимают очередь, и все, у кого в нём есть активные талоны |
| Поля мастера | `accepts` — «Принимает живую очередь»; `bookings` — до трёх ближайших записей на время, которые ещё не закончились, `{ id, start_at, end_at, status, client_name }`; `entries` — активные талоны: у мастера, вызванные, ждущие по порядку; `recent` — «не подошли» за последний час |
| Ошибки | 400; 401/403; 404 филиал другого бизнеса или неизвестный; ошибки очереди |

### POST `/api/dashboard/queue`

<!-- api-contract: POST /api/dashboard/queue -->

| Часть | Контракт |
| --- | --- |
| Вход | `Idempotency-Key`; JSON strict `{ branch_id, staff_id \| null (к любому), service_ids (1–5), client_id?, client_name? (≤100), client_phone? (≤32), client_email? }`: аккаунт, или имя и телефон, или никого («Клиент в зале»). Аккаунт — только клиент этого бизнеса (была запись) или найденный по подтверждённому телефону/e-mail, который передан вместе с ним (поиск `GET /api/users/search`); «к любому» — только мастера этого филиала |
| Успех | `data: { entry, replayed }`; без сообщений клиенту. Талон с ресепшена не считается в правилах самого клиента (один свой талон в Kelchi, 3 в день, блок на 7 дней) |
| Ошибки | 400 (`walk_in_client_unknown` — аккаунт не клиент бизнеса и контакт не совпал, после 20261214090000); 401/403; 404; 409 `walk_in_request_conflict` — тот же `Idempotency-Key` с другим запросом; 429 — больше 30 добавлений за 10 минут; ошибки очереди (`walk_in_disabled` при режиме `off`) |

### POST `/api/dashboard/queue/[id]/call`

<!-- api-contract: POST /api/dashboard/queue/[id]/call -->

| Часть | Контракт |
| --- | --- |
| Что | Позвать ждущего: `called`, визит ставится на «сейчас» (или сразу за тем, который заканчивается в ближайшие 15 минут); клиенту «Мастер готов» |
| Успех | ответ команды |
| Ошибки | 401/403; 404 талон другого бизнеса или неизвестный; 409 `walk_in_invalid_transition`; ошибки очереди |

### POST `/api/dashboard/queue/[id]/start`

<!-- api-contract: POST /api/dashboard/queue/[id]/start -->

| Часть | Контракт |
| --- | --- |
| Что | Начать визит ждущего или вызванного: `serving`, визит начинается сейчас, поверх любой записи. Предыдущий визит очереди у этого мастера заканчивается (`finished`), визит на время со статусом «Выполнено» — тоже, если прошла хотя бы половина |
| Успех | ответ команды |
| Ошибки | 401/403; 404 талон другого бизнеса или неизвестный; 409 `walk_in_invalid_transition`; ошибки очереди |

### POST `/api/dashboard/queue/[id]/done`

<!-- api-contract: POST /api/dashboard/queue/[id]/done -->

| Часть | Контракт |
| --- | --- |
| Что | Готово, для `serving` и `called`: `done`, запись занимает время от начала визита до «сейчас», но не дольше планового. Запись не отменяется, что бы ни стояло на это время. «Финансы» выключены — запись сразу «Выполнено» той же командой, что `mark-attendance`; включены — остаётся «Подтверждено» до закрытия смены |
| Успех | ответ команды |
| Ошибки | 401/403; 404 талон другого бизнеса или неизвестный; 409 `walk_in_invalid_transition`; ошибки очереди |

### POST `/api/dashboard/queue/[id]/skip`

<!-- api-contract: POST /api/dashboard/queue/[id]/skip -->

| Часть | Контракт |
| --- | --- |
| Что | Не подошёл: `skipped`, запись «Не пришёл», клиенту `queue_closed` |
| Успех | ответ команды; `entry.return_until` — сколько времени работает `return` |
| Ошибки | 401/403; 404 талон другого бизнеса или неизвестный; 409 `walk_in_invalid_transition`; ошибки очереди |

### POST `/api/dashboard/queue/[id]/return`

<!-- api-contract: POST /api/dashboard/queue/[id]/return -->

| Часть | Контракт |
| --- | --- |
| Что | Вернуть того, кто «не подошёл»: тот же талон снова `waiting` на прежнем месте в порядке, запись «Подтверждено». Только в тот же день и в течение 60 минут |
| Успех | ответ команды |
| Ошибки | 401/403; 404 талон другого бизнеса или неизвестный; 409 `walk_in_already_queued` (человек уже встал заново), `walk_in_invalid_transition` (час прошёл или статус записи исправили); ошибки очереди |

### POST `/api/dashboard/queue/[id]/remove`

<!-- api-contract: POST /api/dashboard/queue/[id]/remove -->

| Часть | Контракт |
| --- | --- |
| Что | Убрать: `removed`, запись отменяется, клиенту `queue_closed`; кто и почему — в историю записи |
| Тело | причина, как у [POST /api/bookings/[id]/cancel](BOOKING_AND_CATALOG.md): `{ reason_code, reason_text? }`. С cookie обязательна (`400 cancel_reason_required`), с Bearer без неё — «не указана» (старая версия приложения); неверная — `400 cancel_reason_invalid` |
| Успех | ответ команды |
| Ошибки | 401/403; 404 талон другого бизнеса или неизвестный; 409 `walk_in_invalid_transition`; ошибки очереди |

### GET `/api/dashboard/queue/staff/[staffId]`

<!-- api-contract: GET /api/dashboard/queue/staff/[staffId] -->

| Часть | Контракт |
| --- | --- |
| Что | Кто ещё впереди у мастера сегодня. Спрашивают перед закрытием смены: места в очереди закрываются вместе с ней, записи на время остаются |
| Успех | `data: { waiting, serving, booked_ahead, next_booking_at }`: талоны `waiting` и `called`; `serving` — визиты, которые ещё идут; подтверждённые записи на время с этой минуты до конца дня салона, без тех, чья сумма уже в смене, и начало ближайшей (или `null`). По всем филиалам |
| Ошибки | 401/403; 404 мастер другого бизнеса; 500 `internal` |

### POST `/api/dashboard/queue/staff/[staffId]/call-next`

<!-- api-contract: POST /api/dashboard/queue/staff/[staffId]/call-next -->

| Часть | Контракт |
| --- | --- |
| Вход | тела может не быть; JSON strict `{ finish_id?, entry_id? }`. `finish_id` — «Готово, следующий»: талон, чей визит идёт на экране, он заканчивается первым; у мастера уже другой человек — ничего не происходит (`changed: false`). `entry_id` — кого назвала кнопка: он уже вызван или у мастера — ничего не происходит (`changed: false`), ушёл — никто другой вместо него не зовётся |
| Что | «Позвать следующего», как `call`. Без `entry_id` — первый по порядку; кто сегодня уже не успевает — после тех, кто успевает |
| Успех | ответ команды |
| Ошибки | 400 `validation`; 401/403; 404 мастер другого бизнеса или талон другого мастера; 409 `walk_in_queue_empty`; ошибки очереди |

Источники: [HTTP](../../apps/web/src/lib/walkInQueue/walkInQueueHttp.ts), [service](../../apps/web/src/lib/walkInQueue/walkInQueueService.ts), [тело call-next](../../apps/web/src/lib/walkInQueue/callNextBody.ts), [SQL](../../supabase/migrations/20261231690000_queue_real_time.sql), [тесты](../../apps/web/src/__tests__/lib/walkInQueue/walkInQueueHttp.test.ts), [SQL-тест](../../scripts/test-queue-and-slots-db.mjs).

## Администратор салона

Человек со строкой `branch_admins`, правила — [ADMINISTRATOR](../ADMINISTRATOR.md). Общее для раздела:

- **Доступ.** `/api/administrator/**` — [access.ts](../../apps/web/src/lib/administrator/access.ts): cookie-сессия или Bearer; филиалы читаются на каждый запрос. 401 — нет сессии; 403 `forbidden` — ни одного открытого филиала (в том числе владелец: у него свой кабинет) или чужой филиал; 404 — запись или талон другого филиала, как несуществующие. Владелец: `/api/dashboard/administrators/**` — текущий бизнес из `getBizContextForManagers`, но команда SQL пускает только владельца: роли admin 403.
- **Ответы** собираются из перечисленных полей: без цен, акций, `client_id`, e-mail и полного номера (`client_phone_masked` — «•••• 12 34»). Полный номер — только `POST …/phone`. Пожелание клиента к записи (`client_note`, 25.12.2026) в них есть.
- **Прочее.** Отмена, перенос, просьбы мастеров, история и новая запись — общие маршруты `/api/bookings/**`, филиал проверяет их SQL. Неизвестный сбой — 500 `internal` без текста базы; занятая блокировка — 503 `service_unavailable`.

### POST `/api/administrator/bookings/[id]/confirm`

<!-- api-contract: POST /api/administrator/bookings/[id]/confirm -->

| Часть | Контракт |
| --- | --- |
| Вход | тело не читается |
| Успех | `data: { confirmed: true }`; уже подтверждённая — тот же ответ |
| Ошибки | 401/403/404; ошибки `confirm_booking`, как в `POST /api/bookings/[id]/confirm` |

### POST `/api/administrator/bookings/[id]/attendance`

<!-- api-contract: POST /api/administrator/bookings/[id]/attendance -->

| Часть | Контракт |
| --- | --- |
| Вход | JSON strict `{ attended: boolean }` |
| Успех | `data: { status }` (`paid` — «Выполнено», `no_show`) — без сведений об акции и абонементе |
| Ошибки | 400; 401/403/404; коды отметки посещения, как в `POST /api/bookings/[id]/mark-attendance`. Свой визит как мастера — по правилам мастера: «Не пришёл» — 403, при включённых «Финансах» «Пришёл» — 409 (его закрывает смена) |

### POST `/api/administrator/bookings/[id]/phone`

<!-- api-contract: POST /api/administrator/bookings/[id]/phone -->

| Часть | Контракт |
| --- | --- |
| Что | Полный номер клиента одной записи. Записывается в журнал владельца; повтор по той же записи в тот же день лимит не тратит |
| Успех | `data: { phone }` |
| Ошибки | 401/403/404 (`not_found` и тогда, когда номера нет); 429 `phone_limit` — больше 50 разных записей за день |

### POST `/api/administrator/clients`

<!-- api-contract: POST /api/administrator/clients -->

| Часть | Контракт |
| --- | --- |
| Что | «Добавить клиента» в кабинете администратора (25.12.2026): один клиент в базу бизнеса этого филиала. Та же загрузка, что [у владельца](#post-apidashboardclientsimport), одной строкой; правила — [ADMINISTRATOR](../ADMINISTRATOR.md#новые-клиенты) |
| Вход | JSON strict `{ branch_id, name (1–120), phone (1–60, любое написание) }` |
| Успех | `data: { result }`: `added`; `existing` — номер уже есть, карточка не изменилась; `team` — номер сотрудника, не добавлен. Имени, ключа карточки и самого номера в ответе нет |
| Ошибки | 400 `validation` (нет имени, номер неполный); 401/403; 409 `clients_full` — у бизнеса уже 20 000 добавленных; 429 `client_limit` — 200 попыток за сутки, считая `existing` и `team`; 429 normal. Имена и телефоны не логируются |

Источники: [route](../../apps/web/src/app/api/administrator/clients/route.ts), [HTTP](../../apps/web/src/lib/administrator/deskHttp.ts), [SQL](../../supabase/migrations/20261231780000_administrator_adds_a_client.sql).

### GET `/api/administrator/queue`

<!-- api-contract: GET /api/administrator/queue -->

| Часть | Контракт |
| --- | --- |
| Вход | query strict `branch_id` — свой филиал |
| Успех | как `GET /api/dashboard/queue`, но талон — `id, status, booking_id, staff_id, start_at, end_at, eta_start, position, joined_at, called_at, serving_at, closed_at, origin, call_count, client_name, client_phone_masked, booking_status, fits_today, delay_min, booked_ahead, return_until, gets_messages, later_booking{start_at,staff_name}, services[]{id,name_ru,name_ky,name_en,duration_min}` |
| Ошибки | 400; 401/403; ошибки очереди |

### POST `/api/administrator/queue`

<!-- api-contract: POST /api/administrator/queue -->

| Часть | Контракт |
| --- | --- |
| Вход | `Idempotency-Key`; JSON strict `{ branch_id, staff_id \| null, service_ids (1–5), client_name?, client_phone? }`. Аккаунт клиента не принимается: поиска по базе у администратора нет |
| Успех | `data: { entry, replayed }`, талон как в `GET` |
| Ошибки | 400; 401/403; 409 `walk_in_request_conflict`; 429 — больше 30 добавлений за 10 минут; ошибки очереди |

### POST `/api/administrator/queue/[id]/[action]`

<!-- api-contract: POST /api/administrator/queue/[id]/[action] -->

| Часть | Контракт |
| --- | --- |
| Вход | `action` — `call`, `start`, `done`, `skip`, `remove`, `return`; другое — 404. Для `remove` обязательна причина `{ reason_code, reason_text? }` |
| Успех | [ответ команды](#живая-очередь-ресепшен), талон как в `GET` |
| Ошибки | 400; 401/403; 404 талон другого филиала; ошибки очереди |

### POST `/api/administrator/queue/staff/[staffId]/call-next`

<!-- api-contract: POST /api/administrator/queue/staff/[staffId]/call-next -->

| Часть | Контракт |
| --- | --- |
| Что | «Позвать следующего» и «Готово, следующий». Где мастер работает сегодня, знает только команда SQL: она и отказывает за другой филиал |
| Вход | необязательное тело `{ finish_id?, entry_id? }`, как у `POST /api/dashboard/queue/staff/[staffId]/call-next` |
| Успех | как у действия с талоном |
| Ошибки | 400 `validation`; 401/403; 404 мастер другого бизнеса; 409 `walk_in_queue_empty`; ошибки очереди |

### POST `/api/administrator/invitation/preview`

<!-- api-contract: POST /api/administrator/invitation/preview -->

| Часть | Контракт |
| --- | --- |
| Вход | нужна сессия; JSON strict `{ token }` из ссылки `/administrator/invite#<token>` |
| Успех | `data: { business_name, all_branches, branches[], accepted, expires_at }`; `accepted: true` — этот же человек уже принял. Ничего не меняет |
| Ошибки | 400; 401; 403 `link_foreign` (ссылка для другого человека команды), `link_dismissed` (у человека здесь только закрытая карточка: нужна ссылка на его имя); 404 `link_invalid`; 409 `link_used`, `link_cancelled`, `link_expired`, `administrator_already_manages`, `account_closing`; 429 |

### POST `/api/administrator/invitation/accept`

<!-- api-contract: POST /api/administrator/invitation/accept -->

| Часть | Контракт |
| --- | --- |
| Вход | как у `preview` |
| Успех | `data: { already, business_name }`; второе нажатие того же человека — `already: true` |
| Ошибки | как у `preview` |

### POST `/api/administrator/leave`

<!-- api-contract: POST /api/administrator/leave -->

| Часть | Контракт |
| --- | --- |
| Вход | JSON strict `{ biz_id }`: только про себя |
| Успех | `data: { left }`; `false` — роли уже не было |
| Ошибки | 400; 401 |

### GET `/api/dashboard/administrators`

<!-- api-contract: GET /api/dashboard/administrators -->

| Часть | Контракт |
| --- | --- |
| Успех | `data: { administrators[]{user_id,name,contact,all_branches,branch_ids,since,is_master,phones_30d,clients_30d}, invitations[], team[]{user_id,name,dismissed}, log[] }` — действующие, приглашения без ответа, кого из команды можно позвать (`dismissed` — карточка закрыта), последние изменения. `phones_30d` и `clients_30d` — сколько номеров открыл и клиентов добавил за 30 дней |
| Ошибки | 401/403 |

### POST `/api/dashboard/administrators/invitations`

<!-- api-contract: POST /api/dashboard/administrators/invitations -->

| Часть | Контракт |
| --- | --- |
| Вход | JSON strict `{ all_branches, branch_ids?, user_id? }`; `user_id` — человек команды с привязанным аккаунтом, карточка может быть закрыта; без него — новый человек |
| Успех | `data: { id, link, expires_at }`. Ссылка есть только в этом ответе; сам сайт её никому не отправляет |
| Ошибки | 400; 401/403; 409 `administrator_already`, `administrator_already_manages`, `invitations_limit` |

### DELETE `/api/dashboard/administrators/invitations/[id]`

<!-- api-contract: DELETE /api/dashboard/administrators/invitations/[id] -->

| Часть | Контракт |
| --- | --- |
| Успех | `data: { cancelled }`: ссылка больше не работает; `false` — ждать было уже нечего |
| Ошибки | 401/403 |

### PATCH `/api/dashboard/administrators/[userId]`

<!-- api-contract: PATCH /api/dashboard/administrators/[userId] -->

| Часть | Контракт |
| --- | --- |
| Вход | JSON strict `{ all_branches, branch_ids? }` |
| Успех | `data: { saved: true }`, филиалы заменены; действует со следующего запроса |
| Ошибки | 400; 401/403; 404 — уже не администратор |

### DELETE `/api/dashboard/administrators/[userId]`

<!-- api-contract: DELETE /api/dashboard/administrators/[userId] -->

| Часть | Контракт |
| --- | --- |
| Успех | `data: { removed }`: доступ снят во всех филиалах бизнеса, карточка мастера и записи не меняются; `false` — уже был снят |
| Ошибки | 401/403 |

## Ресепшен: планшет в салоне

Правила — [RECEPTION_DESK](../RECEPTION_DESK.md). Общее для раздела:

- **Доступ.** `/api/reception/**` — [access.ts](../../apps/web/src/lib/reception/access.ts). Сессия аккаунта и Bearer здесь ничего не значат: планшет узнают по cookie `__Secure-kezek-desk`, человека — по номеру экрана, который он открыл со своего телефона: `x-desk-unlock` — рабочий экран, `x-desk-visit` — экран клиента. Один номер вместо другого не подходит. Ни то ни другое не принимает ни один маршрут вне этого раздела.
- **Общие отказы.** 503 `desk_unavailable` — нет `DESK_PIN_SECRET`; 403 `forbidden` — чужой или пустой `Origin` (у GET — `Sec-Fetch-Site` не `same-origin`); 401 `desk_disconnected` — планшет не подключён, отключён или ключ старый; 403 `desk_off`, `desk_blocked`; 429 — лимит.
- **Рабочий экран.** Ещё 423 `desk_locked`: экран закрыт, срок вышел или человек больше не отмечен. Проверяется до работы и ещё раз внутри каждой команды (`desk_command`). 409 `desk_busy` — не выполнено, можно повторить.
- **Экран клиента.** 423 `desk_visit_over`: экран закрыт, срок вышел (90 секунд без ответа планшета, 10 минут всего) или его заменил другой.
- **Бизнес, филиал и автор** берутся из базы. Поле `biz_id`, `branch_id` или автор в теле — 400.
- **Ответы** рабочего экрана — как у [администратора](#администратор-салона): без цен, `client_id`, e-mail и полного номера. `Cache-Control: no-store`.
- **Телефон** того, кто стоит у планшета, — [`/api/queue/desk`](CLIENT_AND_AUTH_FLOWS.md#живая-очередь-записаться-следующим).

### POST `/api/reception/session`

<!-- api-contract: POST /api/reception/session -->

| Часть | Контракт |
| --- | --- |
| Что | Чем является этот планшет и какая версия страницы сейчас на сервере. Раз в сутки ответ меняет ему ключ |
| Вход | тело не читается |
| Успех | `data.status`: `none`; `disconnected` + `reason` (`owner`, `expired`, `key_copied`); `blocked`, `off` + `device_name`; `ready` + `device_name, business_name, branch_name, time_zone, today, queue`. Всегда `build`: версия сайта или `null`; по ней свободный планшет перезагружается |
| Ошибки | общие, кроме 401 |

### POST `/api/reception/pair`

<!-- api-contract: POST /api/reception/pair -->

| Часть | Контракт |
| --- | --- |
| Что | Код для владельца. Планшет получает cookie со своим секретом: один код ничего не подключает |
| Вход | тело не читается |
| Успех | `data: { code, expires_at }`: 8 знаков, 10 минут |
| Ошибки | общие, кроме 401; 429 — больше 10 за минуту с адреса. Общего отказа из-за чужих кодов нет: ушедшим считается код, о котором дольше всех не спрашивали |

### POST `/api/reception/pair/claim`

<!-- api-contract: POST /api/reception/pair/claim -->

| Часть | Контракт |
| --- | --- |
| Что | Согласился ли владелец. При `connected` ставит ключ; повтор даёт тот же ключ |
| Вход | тело не читается |
| Успех | `data.status`: `waiting`, `connected`, `expired` |
| Ошибки | общие, кроме 401 |

### POST `/api/reception/door`

<!-- api-contract: POST /api/reception/door -->

| Часть | Контракт |
| --- | --- |
| Что | «Что открыли с телефона?» и новый код для QR. Планшет зовёт раз в 2–15 секунд. Кто попросил код, тот и дверь: другое окно узнаёт `moved` |
| Вход | заголовок `x-desk-page` — секрет этой страницы (43 знака, только в её памяти); JSON strict `{ code: boolean, showing: uuid \| null, active: boolean }`: нужен ли новый код, что сейчас на экране, трогали ли его |
| Успех | `data: { moved: true }` или `{ moved: false, opened: { as: "client" \| "work", id, name, locale } \| null, over, renew, seen, code: { code, number } \| null }`. `name` клиента — первое слово; `over` — показанное закрыли; `renew` — нужен новый код сразу; `seen` — сколько секунд назад телефон открыл код |
| Limiter | только счётчик в памяти сервера: 120 в минуту на ключ планшета, 600 на адрес |
| Ошибки | 400 `validation`; общие |

### GET `/api/reception/visit`

<!-- api-contract: GET /api/reception/visit -->

| Часть | Контракт |
| --- | --- |
| Что | Из чего выбирает клиент |
| Вход | заголовок `x-desk-visit` |
| Успех | `data: { name, services[]{id,name_ru,name_ky,name_en,duration_min,price_from,price_to}, masters[]{id,name,service_ids[]}, last_service_ids[] }`: только услуги, которые здесь кто-то делает, с ценами публичной страницы; `last_service_ids` — что этот человек брал здесь в прошлый раз |
| Ошибки | 423 `desk_visit_over` — экран клиента закрыт, вышел срок или нет заголовка; ошибки планшета (общие) |

### GET `/api/reception/visit/preview`

<!-- api-contract: GET /api/reception/visit/preview -->

| Часть | Контракт |
| --- | --- |
| Что | Сколько ждать у «Любого мастера» и у каждого, кто работает сегодня |
| Вход | заголовок `x-desk-visit`; query `service_id` 1–5 раз |
| Успех | как `GET /api/queue/preview`, у каждого варианта ещё `shift_open` |
| Ошибки | 400; ошибки очереди; 423 `desk_visit_over` — экран клиента закрыт, вышел срок или нет заголовка; ошибки планшета (общие) |

### POST `/api/reception/visit/join`

<!-- api-contract: POST /api/reception/visit/join -->

| Часть | Контракт |
| --- | --- |
| Что | Место в очереди. Экран клиента закрывается; мастеру уходит уведомление |
| Вход | заголовок `x-desk-visit`; `Idempotency-Key`; JSON strict `{ staff_id: uuid \| null, service_ids (1–5) }` |
| Успех | `data: { staff_name, status, eta_start, people_ahead, booked_ahead, told_by }` — о самом человеке ничего. Повтор того же запроса отвечает тем же местом |
| Ошибки | 400; ошибки очереди; 423 `desk_visit_over` — экран клиента закрыт, вышел срок или нет заголовка; ошибки планшета (общие) |

### POST `/api/reception/visit/close`

<!-- api-contract: POST /api/reception/visit/close -->

| Часть | Контракт |
| --- | --- |
| Что | Закрыть экран клиента. Повтор и опоздавший вызов отвечают тем же |
| Вход | заголовок `x-desk-visit`; тело не читается |
| Успех | `data: { closed: true }` |
| Ошибки | 423 `desk_visit_over` — экран клиента закрыт, вышел срок или нет заголовка; ошибки планшета (общие) |

### GET `/api/reception/day`

<!-- api-contract: GET /api/reception/day -->

| Часть | Контракт |
| --- | --- |
| Что | Мастера рядом с QR |
| Вход | query `day` (`YYYY-MM-DD`), от недели назад до 60 дней вперёд |
| Успех | `data: { day, closed: null \| {from,to,note}, staff[]{name, hours[]{start,end}, breaks[], busy[]{start_at,end_at}, waiting} }` — без клиентов, услуг, номеров и id |
| Limiter | как у `door` |
| Ошибки | 400; общие |

### POST `/api/reception/lock`

<!-- api-contract: POST /api/reception/lock -->

| Часть | Контракт |
| --- | --- |
| Что | Закрыть рабочий экран. Повтор и опоздавший вызов отвечают тем же |
| Вход | тело не читается |
| Успех | `data: { locked: true }` |
| Ошибки | общие |

### POST `/api/reception/activity`

<!-- api-contract: POST /api/reception/activity -->

| Часть | Контракт |
| --- | --- |
| Что | Человек ещё работает: сдвигает 3 минуты, но не общий час |
| Вход | тело не читается |
| Успех | `data: { open: true }` |
| Ошибки | общие отказы открытого экрана |

### GET `/api/reception/bookings`

<!-- api-contract: GET /api/reception/bookings -->

| Часть | Контракт |
| --- | --- |
| Вход | query `day` |
| Успех | `data: { day, bookings[]{id,status,start_at,end_at,staff_id,staff_name,client_name,client_phone_masked,services[],walk_in,client_note} }`; `client_note` в списке всегда `null`: экран планшета видят все, пожелание — в открытой записи |
| Ошибки | 400; общие отказы открытого экрана |

### POST `/api/reception/bookings`

<!-- api-contract: POST /api/reception/bookings -->

| Часть | Контракт |
| --- | --- |
| Что | Новая запись: одна услуга, клиент по имени или номеру. Аккаунт клиента не ищется |
| Вход | `Idempotency-Key`; JSON strict `{ service_id, staff_id, start_at, client_name?, client_phone? }`, нужно имя или номер |
| Успех | `data: { booking_id }` |
| Ошибки | 400; ошибки `POST /api/bookings/internal` (занятое время, закрытый филиал); общие отказы открытого экрана |

### GET `/api/reception/bookings/[id]`

<!-- api-contract: GET /api/reception/bookings/[id] -->

| Часть | Контракт |
| --- | --- |
| Успех | запись с пожеланием клиента (`client_note`) и `history`, `can_attend`, `can_no_show`, `in_shift` (свой визит мастера при включённых «Финансах»: его закрывает смена); `can_confirm` всегда `false` |
| Ошибки | 404 — другой филиал; общие отказы открытого экрана |

### POST `/api/reception/bookings/[id]/cancel`

<!-- api-contract: POST /api/reception/bookings/[id]/cancel -->

| Часть | Контракт |
| --- | --- |
| Вход | JSON `{ reason_code, reason_text? }`, причина обязательна |
| Успех | `data: { cancelled: true }` |
| Ошибки | 400; ошибки `POST /api/bookings/[id]/cancel`; общие отказы открытого экрана |

### GET `/api/reception/bookings/[id]/move`

<!-- api-contract: GET /api/reception/bookings/[id]/move -->

| Часть | Контракт |
| --- | --- |
| Вход | query `day` |
| Успех | как `GET /api/bookings/[id]/move`, `client_phone` всегда `null` |
| Ошибки | 400; 404; общие отказы открытого экрана |

### POST `/api/reception/bookings/[id]/move`

<!-- api-contract: POST /api/reception/bookings/[id]/move -->

| Часть | Контракт |
| --- | --- |
| Вход | как `POST /api/bookings/[id]/move` |
| Успех | как там же |
| Ошибки | как там же; общие отказы открытого экрана |

### POST `/api/reception/bookings/[id]/attendance`

<!-- api-contract: POST /api/reception/bookings/[id]/attendance -->

| Часть | Контракт |
| --- | --- |
| Вход | JSON strict `{ attended: boolean }` |
| Успех | `data: { status }` |
| Ошибки | как `POST /api/administrator/bookings/[id]/attendance`; общие отказы открытого экрана |

### POST `/api/reception/bookings/[id]/phone`

<!-- api-contract: POST /api/reception/bookings/[id]/phone -->

| Часть | Контракт |
| --- | --- |
| Что | Полный номер одной записи, в том же журнале и лимите, что у администратора; для владельца на этом экране тоже |
| Успех | `data: { phone }` |
| Ошибки | 404; 429 `phone_limit`; общие отказы открытого экрана |

### GET `/api/reception/options`

<!-- api-contract: GET /api/reception/options -->

| Часть | Контракт |
| --- | --- |
| Успех | `data: { services[]{id,duration_min,name_ru,name_ky,name_en}, staff[]{id,name,service_ids[]} }` — без цен |
| Ошибки | общие отказы открытого экрана |

### GET `/api/reception/slots`

<!-- api-contract: GET /api/reception/slots -->

| Часть | Контракт |
| --- | --- |
| Вход | query strict `day, service_id, staff_id` |
| Успех | `data: { slots[] }` только своего филиала |
| Ошибки | 400; общие отказы открытого экрана |

### GET `/api/reception/queue`

<!-- api-contract: GET /api/reception/queue -->

| Часть | Контракт |
| --- | --- |
| Успех | как `GET /api/administrator/queue` |
| Ошибки | ошибки очереди; общие отказы открытого экрана |

### POST `/api/reception/queue`

<!-- api-contract: POST /api/reception/queue -->

| Часть | Контракт |
| --- | --- |
| Вход | `Idempotency-Key`; как `POST /api/administrator/queue`, без `branch_id` |
| Успех | `data: { entry, replayed }` |
| Ошибки | 400; ошибки очереди; общие отказы открытого экрана |

### POST `/api/reception/queue/[id]/[action]`

<!-- api-contract: POST /api/reception/queue/[id]/[action] -->

| Часть | Контракт |
| --- | --- |
| Вход | как `POST /api/administrator/queue/[id]/[action]` |
| Успех | как там же |
| Ошибки | как там же; общие отказы открытого экрана |

### POST `/api/reception/queue/staff/[staffId]/call-next`

<!-- api-contract: POST /api/reception/queue/staff/[staffId]/call-next -->

| Часть | Контракт |
| --- | --- |
| Что | «Позвать следующего» и «Готово, следующий» |
| Вход | как `POST /api/administrator/queue/staff/[staffId]/call-next` |
| Успех | как у действия с местом в очереди |
| Ошибки | 400 `validation`; 404; 409 `walk_in_queue_empty`; общие отказы открытого экрана |

### GET `/api/dashboard/reception`

<!-- api-contract: GET /api/dashboard/reception -->

| Часть | Контракт |
| --- | --- |
| Что | Планшеты, люди и история ресепшена для приложения. Страница сайта читает то же самое сама |
| Вход | cookie сайта или Bearer приложения; query strict `biz_id`. Маршрут только читает, поэтому бизнес называют, а не делают текущим |
| Успех | `data: { enabled: false }` — у бизнеса нет ресепшена, это не владелец или сервер не настроен. Иначе `data: { enabled: true, time_zone, devices[], branches[{id,name,people[]}], team[], without_account, openings[], log[] }` |
| Ошибки | 400; 401/403; 429; 500 |

Команды ниже действуют на текущий бизнес. Заголовок `X-Kezek-Biz-Id` другого бизнеса → 409 `business_mismatch`, ничего не меняется.

### POST `/api/dashboard/reception/pairing/preview`

<!-- api-contract: POST /api/dashboard/reception/pairing/preview -->

| Часть | Контракт |
| --- | --- |
| Что | Показывает ли код новый планшет. Ничего не меняет |
| Вход | JSON strict `{ code }`; регистр, пробелы и дефисы не важны |
| Успех | `data: { created_at, expires_at }` |
| Ошибки | 401; 403 — не владелец (роли admin тоже); 404 `desk_code`; 429; 503 |

### POST `/api/dashboard/reception/pairing/approve`

<!-- api-contract: POST /api/dashboard/reception/pairing/approve -->

| Часть | Контракт |
| --- | --- |
| Что | Согласие владельца. Ключ планшет забирает сам. Владельцу уходит письмо или Telegram |
| Вход | JSON strict `{ code, branch_id, name }`, имя 1–60 знаков |
| Успех | `data: { approved: true }` |
| Ошибки | как у `preview`; 400; 409 `desk_devices_limit` — в филиале уже 2 |

### PATCH `/api/dashboard/reception/devices/[id]`

<!-- api-contract: PATCH /api/dashboard/reception/devices/[id] -->

| Часть | Контракт |
| --- | --- |
| Вход | JSON strict `{ action: "disconnect" \| "unblock" }` или `{ action: "rename", name }` |
| Успех | `data: { changed }` |
| Ошибки | 400; 401/403; 404. Работает и без `DESK_PIN_SECRET` |

### PUT `/api/dashboard/reception/people`

<!-- api-contract: PUT /api/dashboard/reception/people -->

| Часть | Контракт |
| --- | --- |
| Что | Кто открывает рабочий экран в филиале. Администраторы филиала отмечены сами и не убираются |
| Вход | JSON strict `{ branch_id, user_ids (1–100), on }` |
| Успех | `data: { changed }` |
| Ошибки | 400 — в том числе человек без работающей карточки; 401/403; 503 |

### GET `/api/dashboard/reception/day`

<!-- api-contract: GET /api/dashboard/reception/day -->

| Часть | Контракт |
| --- | --- |
| Что | Кто сейчас у какого мастера и день филиала по мастерам: как пришли клиенты, кто не подошёл, сколько времени смены прошло без клиентов. Планшет для этого не нужен |
| Вход | cookie сайта или Bearer приложения; query strict `branch_id`, `day?` (`YYYY-MM-DD`; без него — сегодня по времени салона; не дальше трёх месяцев назад и не позже сегодня) |
| Успех | `data: { day, today, time_zone, at, shifts, queue, staff[], claims[] }`; `staff[]`: `{ id, name, shift, shift_opened_at, shift_closed_at, work[], visits[]{start_at,end_at,queue}, gaps[], work_min, free_min, now, counts }`; `now.state`: `queue, called, booking, over, off, before, break, free` (только сегодня); `counts`: `served, unmarked, ahead, waiting, no_show, left, removed, expired, ways{online,phone,tablet,master,team}`; `claims[]` — «Я у мастера» против «не подошёл». Денег нет |
| Ошибки | 400 — такого дня нет; 401/403; 404 — чужой филиал; 429 — счёт в памяти сервера, без общего лимитера: страница спрашивает раз в 30 секунд; 500 |


## Подарочные сертификаты

Правила — [GIFT_CERTIFICATES](../GIFT_CERTIFICATES.md). Типы ответов — [`giftCertificates.ts`](../../packages/shared-client/src/giftCertificates.ts), коды отказов — [`giftCertificates.ts` сервера](../../apps/web/src/lib/giftCertificates.ts). Сертификат в ответах: `{ id, code, version, amount, left, used, paymentMethod, recipientName, giverName, validUntil, soldAt, branchId, cancelledAt, refundAmount, cancelReason, state }`.

### GET `/api/dashboard/gift-certificates`

<!-- api-contract: GET /api/dashboard/gift-certificates -->

Список и сколько заведение должно гостям.

| Поле | Значение |
| --- | --- |
| Доступ | Manager wrapper, SQL проверяет ещё раз: владелец бизнеса или платформенный админ; администратору 403 `forbidden` |
| Query | `finished` 0/1, `search` (код или имя, до 100), `before` + `beforeId` (следующая страница), `limit` 1–100 |
| Успех | `data`: `{ items, hasMore, owed, active, finished }` |
| Ошибки | 400; 401; 403; 503 |

### POST `/api/dashboard/gift-certificates`

<!-- api-contract: POST /api/dashboard/gift-certificates -->

Записывает продажу; деньги заведение уже приняло.

| Поле | Значение |
| --- | --- |
| Доступ | Manager wrapper, SQL проверяет ещё раз: владелец бизнеса или платформенный админ; администратору 403 `forbidden`. Limiter `normal` |
| Заголовок | `Idempotency-Key: <uuid>` обязателен: повтор с тем же ключом отвечает той же продажей |
| Тело | strict `{ amount: целое 1–1000000, paymentMethod: cash \| card \| transfer, branchId?, recipientName?, giverName? }` |
| Успех | `data`: `{ certificate, replayed }` |
| Ошибки | 400 (в том числе не выбран филиал); 403 `plan_feature_required`; 409 `section_off`; 409 `CERTIFICATE_REQUEST_REUSED` |

### GET `/api/dashboard/gift-certificates/[id]`

<!-- api-contract: GET /api/dashboard/gift-certificates/[id] -->

Карточка: сертификат, `soldByName`, `inOpenShift`, `uses` (визиты) и `events` (журнал).

| Поле | Значение |
| --- | --- |
| Доступ | Manager wrapper, SQL проверяет ещё раз: владелец бизнеса или платформенный админ; администратору 403 `forbidden` |
| Ошибки | 401; 403; 404 |

### POST `/api/dashboard/gift-certificates/[id]/extend`

<!-- api-contract: POST /api/dashboard/gift-certificates/[id]/extend -->

Продлевает срок; истёкший тоже.

| Поле | Значение |
| --- | --- |
| Тело | strict `{ version, validUntil: YYYY-MM-DD }` |
| Ошибки | 400 `validation` (дата не позже прежней или дальше 1830 дней); 404; 409 `CERTIFICATE_STALE`, `CERTIFICATE_CANCELLED` |

### POST `/api/dashboard/gift-certificates/[id]/reissue`

<!-- api-contract: POST /api/dashboard/gift-certificates/[id]/reissue -->

Новый код вместо потерянного; старый не действует сразу.

| Поле | Значение |
| --- | --- |
| Тело | strict `{ version }` |
| Ошибки | 404; 409 `CERTIFICATE_STALE`, `CERTIFICATE_CANCELLED` |

### POST `/api/dashboard/gift-certificates/[id]/cancel`

<!-- api-contract: POST /api/dashboard/gift-certificates/[id]/cancel -->

Записывает возврат остатка.

| Поле | Значение |
| --- | --- |
| Тело | strict `{ version, reason: 3–500, expectedRefund }` — сумма, которую человек видел на экране |
| Ошибки | 400; 404; 409 `CERTIFICATE_STALE` (в том числе остаток изменился), `CERTIFICATE_IN_OPEN_SHIFT`, `CERTIFICATE_CANCELLED` |

## Выходные мастеров

Мастера сами выбирают выходной на следующую неделю (не больше одного отдыхающего в день в группе связанных филиалов), руководитель назначает, снимает и оставляет «сверх правила». SQL — [20261224090000](../../supabase/migrations/20261224090000_staff_day_off.sql), [20261224090100](../../supabase/migrations/20261224090100_staff_day_off_rpcs.sql); типы ответа — [@shared-client/dayOff](../../packages/shared-client/src/dayOff.ts).

Общее для всех маршрутов раздела:

- **Шлюзы по порядку.** 1) `DAY_OFF_PICKS_ENABLED === 'true'`, иначе 503 `service_unavailable` («Выбор выходных пока недоступен.») **до** auth. 2) Настройка бизнеса `day_off_settings.enabled`, иначе 403 `day_off_disabled` — для маршрутов мастера и записей руководителя; доска руководителя, журнал и настройки читаются и при выключенной настройке (чтобы владелец мог её включить, `PUT …/settings` тоже работает).
- **Доступ.** Мастер — [getStaffContextForRequest](../../apps/web/src/lib/authBiz.ts) (cookie сайта или Bearer приложения, карточка из `X-Kezek-Staff-Id`); руководитель — [getBizContextForManagers](../../apps/web/src/lib/authBiz.ts) (текущий бизнес). SQL повторно проверяет актора.
- **Ответы.** Успех — `{ ok: true, data }` в camelCase; ошибка — `{ ok: false, error, message, details? }`, `details` в camelCase, `message` на языке запроса. Каждый ответ несёт `Cache-Control: private, no-store`. Записи (POST/PUT) — limiter `normal`.
- **Повтор.** На `DAY_OFF_STALE` (группа филиалов изменилась между блокировками) маршрут один раз повторяет RPC в новой транзакции; второй STALE — 409 `day_off_stale`.
- **Уведомления.** После успешной команды руководителя или отмены мастером worker outbox отправляет поставленные уведомления сразу после ответа; остальное досылает cron `booking-notifications`.

Коды ошибок RPC → HTTP:

| RPC | HTTP | `error` | `details` |
| --- | --- | --- | --- |
| флаг выключен | 503 | `service_unavailable` | — |
| `DAY_OFF_DISABLED` | 403 | `day_off_disabled` | — |
| `DAY_OFF_FORBIDDEN` | 403 | `forbidden` | — |
| `DAY_OFF_NOT_FOUND` | 404 | `not_found` | — |
| `DAY_OFF_INVALID` / неверное тело | 400 | `validation` | — |
| `DAY_OFF_MODE_FIXED` | 403 | `day_off_mode_fixed` | `{ mode, quota }` |
| `DAY_OFF_PAST` | 409 | `day_off_past` | — |
| `DAY_OFF_FROZEN` | 409 | `day_off_frozen` | `{ freezesAt }` |
| `DAY_OFF_NOT_OPEN` | 409 | `day_off_not_open` | `{ opensAt }` |
| `DAY_OFF_NOT_WORKING_DAY` | 409 | `day_off_not_working_day` | `{ source }` |
| `DAY_OFF_QUOTA` | 409 | `day_off_quota` | `{ quota, used, weekStart }` |
| `DAY_OFF_TAKEN` | 409 | `day_off_taken` | `{ occupants }` |
| `DAY_OFF_HAS_BOOKINGS` | 409 | `day_off_has_bookings` | `{ bookings: [{ id, startAt, endAt, serviceName, clientName }] }` |
| `DAY_OFF_STALE` после повтора | 409 | `day_off_stale` | — |
| `55P03` / `40001` / `PT409` | 503 | `day_off_busy` | — |
| прочее | 500 | `internal` (логируется без данных) | — |

### GET `/api/staff/me/days-off`

<!-- api-contract: GET /api/staff/me/days-off -->

| Часть | Контракт |
| --- | --- |
| Доступ | Мастер (карточка запроса); шлюзы 1 и 2 |
| Успех | `data: DayOffMasterBoard` — `{ enabled, mode, quotaPerWeek, window, weeks: [W, W+1] }`; неделя `{ weekStart, editable, used, group, days[7] }`, ячейка `{ date, isoWeekday, state, occupants, mine, bookingsCount, canPick, canCancel }`. Причина отсутствия не отдаётся |
| Ошибки | 503; 403 `day_off_disabled`; 401/403/400 карточки; 403 `forbidden`; 404 `not_found` |

### POST `/api/staff/me/days-off`

<!-- api-contract: POST /api/staff/me/days-off -->

| Часть | Контракт |
| --- | --- |
| Вход | JSON strict `{ "date": "YYYY-MM-DD" }`; другие ключи (в том числе `force`) — 400 `validation` |
| Успех | 201 `data: DayOffClaimResult` `{ claimId, date, repeat, forced, frozen, groupBranchIds }`; 200, если этот день уже выбран (`repeat: true`) |
| Ошибки | 400; 403 `day_off_disabled`, `day_off_mode_fixed`; 409 `day_off_past`, `day_off_frozen`, `day_off_not_open`, `day_off_not_working_day`, `day_off_quota`, `day_off_taken`, `day_off_has_bookings`, `day_off_stale`; 503 `day_off_busy`; 429 |

### POST `/api/staff/me/days-off/[id]/cancel`

<!-- api-contract: POST /api/staff/me/days-off/[id]/cancel -->

| Часть | Контракт |
| --- | --- |
| Вход | `id` — UUID заявки (claim) мастера; тело пустое или `{}` |
| Успех | `data: { claimId, date }`; коллегам группы уходит «Освободился выходной», если неделя ещё открыта |
| Ошибки | 404 `not_found` (чужая, снятая или неверный id); 409 `day_off_frozen`, `day_off_not_open`; 403 `day_off_disabled`; 400; 429 |

### GET `/api/dashboard/days-off`

<!-- api-contract: GET /api/dashboard/days-off -->

| Часть | Контракт |
| --- | --- |
| Вход | `weekStart` — понедельник в диапазоне W−1 … W+1 по `businesses.tz`, по умолчанию W+1; иначе 400 `validation` («Неделя должна начинаться с понедельника.») |
| Успех | `data: DayOffTeamBoard` — `{ enabled, settings, window, weekStart, frozen, groups, conflicts, staff }`; у занятых дней `occupants[].claimId`. Работает при выключенной настройке |
| Ошибки | 503; 400; 401/403 контекста |

### POST `/api/dashboard/days-off`

<!-- api-contract: POST /api/dashboard/days-off -->

| Часть | Контракт |
| --- | --- |
| Вход | JSON strict `{ "staffId": uuid, "date": "YYYY-MM-DD", "force"?: boolean }`; `force: true` — сверх правила группы и/или лимита, только после явного подтверждения (записи, нерабочий и прошедший день не форсируются) |
| Успех | 201 / 200 (`repeat`) `data: DayOffClaimResult`; мастеру — «Вам поставили выходной», в закрытой неделе ещё и другим руководителям |
| Ошибки | 400; 403 `day_off_disabled`, `forbidden`; 404; 409 `day_off_past`, `day_off_not_working_day`, `day_off_quota`, `day_off_taken`, `day_off_has_bookings`, `day_off_stale`; 503 `day_off_busy`; 429 |

### POST `/api/dashboard/days-off/[id]/cancel`

<!-- api-contract: POST /api/dashboard/days-off/[id]/cancel -->

| Часть | Контракт |
| --- | --- |
| Вход | `id` — UUID активной заявки бизнеса; тело пустое или `{}` |
| Успех | `data: { claimId, date }`; запись в журнал, уведомления мастеру (и в закрытой неделе — руководителям), коллегам — «освободился» в открытой W+1 |
| Ошибки | 404 `not_found`; 409 `day_off_past`; 403 `day_off_disabled`, `forbidden`; 400; 429 |

### POST `/api/dashboard/days-off/[id]/keep`

<!-- api-contract: POST /api/dashboard/days-off/[id]/keep -->

| Часть | Контракт |
| --- | --- |
| Что | «Оставить сверх правила»: заявка становится `forced`, её места в группе освобождаются, конфликт уходит из списка; журнал `kept_over_rule` |
| Успех | `data: { claimId }` |
| Ошибки | 404 `not_found`; 403 `day_off_disabled`, `forbidden`; 400; 429 |

### GET `/api/dashboard/days-off/log`

<!-- api-contract: GET /api/dashboard/days-off/log -->

| Часть | Контракт |
| --- | --- |
| Вход | `weekStart` — понедельник (по умолчанию W+1); `before` — курсор (id записи, целое > 0) |
| Успех | `data: { items: DayOffLogItem[], nextBefore: number \| null }`, по 50 записей, новые первыми; `{ id, at, action, staffId, staffName, day, actorName, actorIsManager, frozen, forced }` (`actorName: null` — система) |
| Ошибки | 503; 400; 401/403 контекста |

### GET `/api/dashboard/days-off/settings`

<!-- api-contract: GET /api/dashboard/days-off/settings -->

| Часть | Контракт |
| --- | --- |
| Успех | `data: DayOffSettings` `{ enabled, opensAt: "10:00", defaultMode: "fixed" \| "pick", defaultQuota }`; бизнес без сохранённых настроек — `{ enabled: false, opensAt: "10:00", defaultMode: "fixed", defaultQuota: 1 }` |
| Ошибки | 503; 401/403 контекста; 500 |

### PUT `/api/dashboard/days-off/settings`

<!-- api-contract: PUT /api/dashboard/days-off/settings -->

| Часть | Контракт |
| --- | --- |
| Вход | JSON strict, хотя бы один ключ: `{ enabled?: boolean, defaultMode?: "fixed" \| "pick", defaultQuota?: 0..7 }`; отсутствующий ключ не меняется; `opensAt` в v1 не задаётся |
| Успех | `data: DayOffSettings` после записи; изменение пишется в журнал |
| Ошибки | 400; 403 `forbidden`; 404; 409 `business_mismatch`: необязательный заголовок `X-Kezek-Biz-Id` называет не текущий бизнес (ничего не меняется); 429 |

### PUT `/api/dashboard/days-off/profile`

<!-- api-contract: PUT /api/dashboard/days-off/profile -->

| Часть | Контракт |
| --- | --- |
| Вход | JSON strict `{ staffIds: uuid[1..200] (без повторов), mode?: "fixed" \| "pick" \| null, quotaPerWeek?: 0..7 \| null }`, хотя бы один из mode/quotaPerWeek; отсутствующий ключ — без изменений, `null` — значение бизнеса по умолчанию |
| Успех | `data: { updated }` — число мастеров в списке |
| Ошибки | 400 `validation` («Укажите режим…»); 403 `day_off_disabled`, `forbidden`; 404 (мастер не из бизнеса); 429 |

Источники: [routes](../../apps/web/src/app/api/dashboard/days-off/route.ts), [HTTP](../../apps/web/src/lib/dayOff/dayOffHttp.ts), [service](../../apps/web/src/lib/dayOff/dayOffService.ts), [mappers](../../apps/web/src/lib/dayOff/dayOffMappers.ts), [уведомления](../../apps/web/src/lib/notifications/dayOffNotificationOutbox.ts), [тесты](../../apps/web/src/__tests__/lib/dayOff/dayOffRoutes.test.ts).

## Закупки

Список закупок филиала с плановой датой: мастера и руководители добавляют пункты, руководитель отмечает их во время закупки и завершает её; некупленное переносится в следующую закупку. SQL — [20261225090000](../../supabase/migrations/20261225090000_supplies.sql), [20261225090100](../../supabase/migrations/20261225090100_supplies_rpcs.sql); типы ответа — [@shared-client/supplies](../../packages/shared-client/src/supplies.ts).

**Прод (9 декабря 2026):** миграции [20261225090000](../../supabase/migrations/20261225090000_supplies.sql) и [20261225090100](../../supabase/migrations/20261225090100_supplies_rpcs.sql) применены, `SUPPLIES_ENABLED=true` на Vercel Production. Проверено: RLS на 6 таблицах без политик, 16 RPC только для `service_role`, чтение доски не создаёт закупку, дубль с другим регистром и пробелами распознаётся (проба в откатанной транзакции).

Общее для всех маршрутов раздела:

- **Шлюз.** `SUPPLIES_ENABLED === 'true'`, иначе 503 `service_unavailable` («Закупки пока недоступны.») **до** auth; приложение по этому ответу скрывает вход (503 `supply_busy` — повтор, а не скрытие).
- **Доступ.** Мастер — [getStaffContextForRequest](../../apps/web/src/lib/authBiz.ts) (cookie сайта или Bearer приложения, карточка из `X-Kezek-Staff-Id`); филиалы мастера — домашний и назначения, действующие сегодня по времени бизнеса. Руководитель (владелец, админ) — [getBizContextForManagers](../../apps/web/src/lib/authBiz.ts) (текущий бизнес). SQL повторно проверяет актора, филиал и бизнес; чужой филиал или пункт — 404.
- **Ответы.** Успех — `{ ok: true, data }` в camelCase; ошибка — `{ ok: false, error, message, details? }`, `message` на языке запроса. Каждый ответ несёт `Cache-Control: private, no-store`. Записи (POST/PUT/PATCH) — limiter `normal`.
- **Текущая закупка** создаётся первой записью в филиале; чтение доски ничего не пишет (до первой записи `round.id = null`). Неактивный филиал — только чтение.
- **Уведомления.** Пункт «Закончилось» уходит руководителям (кроме автора) не чаще раза в час на филиал; напоминания в 18:00 накануне плановой даты и «закупка не завершена» в 10:00 после неё ставит cron `booking-notifications`; тихие часы 22:00–09:00.

Коды ошибок RPC → HTTP:

| RPC | HTTP | `error` | `details` |
| --- | --- | --- | --- |
| флаг выключен | 503 | `service_unavailable` | — |
| `SUPPLY_INVALID` / неверное тело или query | 400 | `validation` | — |
| `SUPPLY_FORBIDDEN` | 403 | `forbidden` | — |
| `SUPPLY_NOT_FOUND` / неверный id пути | 404 | `not_found` | — |
| `SUPPLY_DUPLICATE` | 409 | `supply_duplicate` | `{ item: SupplyItem }` — пункт для «Тоже нужно» |
| `SUPPLY_LIMIT` | 409 | `supply_limit` | `{ limit }` |
| `SUPPLY_ADD_DISABLED` | 403 | `supply_add_disabled` | — |
| `SUPPLY_ROUND_DONE` | 409 | `supply_round_done` | — |
| `SUPPLY_BRANCH_INACTIVE` | 409 | `supply_branch_inactive` | — |
| `SUPPLY_NOT_PENDING` | 409 | `supply_not_pending` | — |
| `SUPPLY_DATE_PAST` | 400 | `supply_date_past` | — |
| `SUPPLY_EMPTY` | 409 | `supply_empty` | — |
| `SUPPLY_NOT_SHOPPING` | 409 | `supply_not_shopping` | — |
| владелец выключил «Закупки» ([BUSINESS_SECTIONS](../BUSINESS_SECTIONS.md)): добавить, изменить, «Тоже нужно», настройки, дата и начало закупки | 409 | `section_off` | `{ section: "supplies" }` |
| `55P03` / `40001` / `PT409` | 503 | `supply_busy` | — |
| прочее | 500 | `internal` (логируется без данных) | — |

### GET `/api/dashboard/supplies`

<!-- api-contract: GET /api/dashboard/supplies -->

| Часть | Контракт |
| --- | --- |
| Доступ | Руководитель текущего бизнеса |
| Вход | Query strict `branchId?` (UUID); без него — первый активный филиал по названию |
| Успех | `data: SupplyBoardResponse` — `{ branches: [{ id, name, isActive }], branchId, board: { round, items, settings, canManage, canAdd, today, timeZone } }`; `items` — текущая закупка, в том числе отмеченные и удалённые |
| Ошибки | 503; 400; 401/403 контекста; 403 `forbidden`; 404 `not_found` (филиал не из бизнеса) |

### PUT `/api/dashboard/supplies/settings`

<!-- api-contract: PUT /api/dashboard/supplies/settings -->

| Часть | Контракт |
| --- | --- |
| Вход | JSON strict `{ staffCanAdd?, notifyOut?, notifyReminders? }` (boolean), хотя бы один ключ; отсутствующий — без изменений |
| Успех | `data: { settings: SupplySettings }` |
| Ошибки | 409 `business_mismatch`: необязательный заголовок `X-Kezek-Biz-Id` называет не текущий бизнес (ничего не меняется); 400; 403 `forbidden`; 404; 429 |

### PATCH `/api/dashboard/supplies/round`

<!-- api-contract: PATCH /api/dashboard/supplies/round -->

| Часть | Контракт |
| --- | --- |
| Вход | JSON strict `{ branchId, roundId?: uuid, plannedDate?: "YYYY-MM-DD" \| null, note?: string \| null }`, хотя бы один из plannedDate/note; отсутствующий ключ — без изменений, `null` — очистить. Дата не позже чем через 366 дней. `roundId` — закупка, которую видел пользователь: завершённая даёт 409 `supply_round_done` (дата не попадает в следующую) |
| Успех | `data: { round: SupplyRound }` текущей закупки (создаётся при первой записи) |
| Ошибки | 400 `validation`, `supply_date_past`; 409 `supply_branch_inactive`, `supply_round_done`; 403; 404; 429; 503 `supply_busy` |

### POST `/api/dashboard/supplies/round/start`

<!-- api-contract: POST /api/dashboard/supplies/round/start -->

| Часть | Контракт |
| --- | --- |
| Вход | JSON strict `{ branchId, roundId }` — закупка, которую видел пользователь |
| Успех | `data: { round }` со статусом `shopping`; повторный старт — без изменений |
| Ошибки | 409 `supply_empty` (нечего покупать), `supply_round_done` (закупка уже завершена), `supply_branch_inactive`; 400; 403; 404; 429 |

### POST `/api/dashboard/supplies/round/stop`

<!-- api-contract: POST /api/dashboard/supplies/round/stop -->

| Часть | Контракт |
| --- | --- |
| Вход | JSON strict `{ branchId, roundId }` |
| Успех | `data: { round }` со статусом `open`; отметки сохраняются; повтор — без изменений |
| Ошибки | 409 `supply_round_done`, `supply_branch_inactive`; 400; 403; 404; 429 |

### POST `/api/dashboard/supplies/round/finish`

<!-- api-contract: POST /api/dashboard/supplies/round/finish -->

| Часть | Контракт |
| --- | --- |
| Вход | JSON strict `{ branchId, roundId, totalAmount?: 0..10 000 000 \| null, nextDate?: "YYYY-MM-DD" \| null }` |
| Успех | `data: SupplyFinishResult` `{ finishedRound, round, carried, repeat }`: некупленное (ожидает и «не нашли») переносится одним пунктом на название в новую закупку с датой `nextDate`; повтор для уже завершённой закупки — `repeat: true` без изменений |
| Ошибки | 409 `supply_not_shopping`, `supply_branch_inactive`; 400 `validation`, `supply_date_past`; 403; 404; 429; 503 `supply_busy` |

### GET `/api/dashboard/supplies/history`

<!-- api-contract: GET /api/dashboard/supplies/history -->

| Часть | Контракт |
| --- | --- |
| Вход | Query strict `branchId` (UUID), `before?` — `finishedAt` (ISO) самой старой показанной закупки |
| Успех | `data: SupplyHistoryResponse` `{ rounds: SupplyHistoryRound[20], hasMore }`, новые первыми |
| Ошибки | 400; 403; 404 |

### GET `/api/dashboard/supplies/history/[roundId]`

<!-- api-contract: GET /api/dashboard/supplies/history/[roundId] -->

| Часть | Контракт |
| --- | --- |
| Вход | `roundId` — UUID закупки бизнеса |
| Успех | `data: SupplyRoundDetail` `{ round, items }` |
| Ошибки | 403; 404 `not_found` |

### POST `/api/dashboard/supplies/items`

<!-- api-contract: POST /api/dashboard/supplies/items -->

| Часть | Контракт |
| --- | --- |
| Вход | JSON strict `{ branchId, name (1..80 после обрезки пробелов), qty?: string(1..30) \| null, note?: string(1..200) \| null, urgency?: "out" \| "low" \| "none" }` |
| Успех | 201 `data: { item: SupplyItem }`; автор становится первым, кто просил. Пункт «Закончилось» ставит уведомление руководителям |
| Ошибки | 409 `supply_duplicate` (`details.item`; совпадение без учёта регистра, пробелов и ё/е), `supply_limit` (200 ожидающих), `supply_branch_inactive`; 400; 403; 404; 429; 503 `supply_busy` |

### PATCH `/api/dashboard/supplies/items/[id]`

<!-- api-contract: PATCH /api/dashboard/supplies/items/[id] -->

| Часть | Контракт |
| --- | --- |
| Вход | `id` — UUID пункта; JSON strict `{ name?, qty?, note?, urgency? }`, хотя бы один ключ; отсутствующий — без изменений, `null` очищает qty/note; срочность может стать «Закончилось» |
| Успех | `data: { item }` |
| Ошибки | 409 `supply_duplicate`, `supply_not_pending`, `supply_round_done`, `supply_branch_inactive`; 400; 403; 404; 429 |

### POST `/api/dashboard/supplies/items/[id]/status`

<!-- api-contract: POST /api/dashboard/supplies/items/[id]/status -->

| Часть | Контракт |
| --- | --- |
| Вход | JSON strict `{ status: "pending" \| "bought" \| "not_found" \| "removed", clientOpId: UUID }`; `clientOpId` создаётся клиентом один раз на отметку и повторяется при повторах |
| Успех | `data: SupplySetStatusResult` `{ item, replayed }`; повтор того же `clientOpId` — текущий пункт с `replayed: true`, ничего не пишет (в том числе после завершения закупки). Тот же `clientOpId` для другого пункта — 400 |
| Ошибки | 409 `supply_round_done`, `supply_duplicate` (возврат при ожидающем пункте с тем же названием), `supply_branch_inactive`; 400; 403; 404; 429; 503 `supply_busy` |

### POST `/api/dashboard/supplies/items/[id]/also`

<!-- api-contract: POST /api/dashboard/supplies/items/[id]/also -->

| Часть | Контракт |
| --- | --- |
| Вход | JSON strict `{ urgency? }` — «Тоже нужно» |
| Успех | `data: { item }`; пользователь добавлен к просившим, срочность только повышается; повтор — без изменений |
| Ошибки | 409 `supply_not_pending`, `supply_round_done`, `supply_branch_inactive`; 400; 403; 404; 429 |

### GET `/api/dashboard/supplies/suggest`

<!-- api-contract: GET /api/dashboard/supplies/suggest -->

| Часть | Контракт |
| --- | --- |
| Вход | Query strict `branchId`, `q?` (до 80 символов); пустой `q` — пустой список без SQL |
| Успех | `data: { names: string[≤8] }` — названия бизнеса за 180 дней, совпадение с начала названия или слова; уже ожидающие в текущей закупке не предлагаются |
| Ошибки | 400; 403; 404 |

### GET `/api/staff/me/supplies`

<!-- api-contract: GET /api/staff/me/supplies -->

| Часть | Контракт |
| --- | --- |
| Доступ | Мастер (карточка запроса), только свои филиалы |
| Вход | Query strict `branchId?`; без него — филиал сегодняшнего назначения, иначе домашний |
| Успех | `data: SupplyBoardResponse`; `canManage: false`; удалённые пункты — только свои; `canAdd` — по настройке `staffCanAdd` |
| Ошибки | 503; 400; 401/403/400 карточки; 403 `forbidden` (чужой филиал, неактивная карточка); 404 |

### POST `/api/staff/me/supplies/items`

<!-- api-contract: POST /api/staff/me/supplies/items -->

| Часть | Контракт |
| --- | --- |
| Вход | Как у руководителя |
| Успех | 201 `data: { item }` |
| Ошибки | 403 `supply_add_disabled` (руководитель выключил), `forbidden`; 409 `supply_duplicate`, `supply_limit`, `supply_branch_inactive`; 400; 404; 429 |

### PATCH `/api/staff/me/supplies/items/[id]`

<!-- api-contract: PATCH /api/staff/me/supplies/items/[id] -->

| Часть | Контракт |
| --- | --- |
| Вход | Как у руководителя; только свои ожидающие пункты |
| Успех | `data: { item }` |
| Ошибки | 403 `forbidden` (чужой пункт), `supply_add_disabled`; 409 `supply_duplicate`, `supply_not_pending`, `supply_round_done`; 400; 404; 429 |

### POST `/api/staff/me/supplies/items/[id]/status`

<!-- api-contract: POST /api/staff/me/supplies/items/[id]/status -->

| Часть | Контракт |
| --- | --- |
| Вход | Как у руководителя; мастер может только удалить свой ожидающий пункт (`removed`) и вернуть его (`pending`) |
| Успех | `data: { item, replayed }` |
| Ошибки | 403 `forbidden` (чужой пункт или другой статус), `supply_add_disabled`; 409 `supply_not_pending`, `supply_duplicate`, `supply_round_done`; 400; 404; 429 |

### POST `/api/staff/me/supplies/items/[id]/also`

<!-- api-contract: POST /api/staff/me/supplies/items/[id]/also -->

| Часть | Контракт |
| --- | --- |
| Вход | JSON strict `{ urgency? }` |
| Успех | `data: { item }` |
| Ошибки | 403 `supply_add_disabled`, `forbidden`; 409 `supply_not_pending`, `supply_round_done`; 400; 404; 429 |

### GET `/api/staff/me/supplies/suggest`

<!-- api-contract: GET /api/staff/me/supplies/suggest -->

| Часть | Контракт |
| --- | --- |
| Вход | Query strict `branchId` (свой филиал), `q?` |
| Успех | `data: { names }` |
| Ошибки | 400; 403; 404 |

Источники: [routes](../../apps/web/src/app/api/dashboard/supplies/route.ts), [HTTP](../../apps/web/src/lib/supplies/suppliesHttp.ts), [service](../../apps/web/src/lib/supplies/suppliesService.ts), [mappers](../../apps/web/src/lib/supplies/suppliesMappers.ts), [уведомления](../../apps/web/src/lib/notifications/supplyNotificationOutbox.ts), [тесты](../../apps/web/src/__tests__/lib/supplies/suppliesRoutes.test.ts), [SQL-тесты](../../scripts/test-supplies-db.mjs).

## Избранное: счётчик для владельца

**Статус (10 декабря 2026): маршрут в коде за флагом `FAVORITES_ENABLED` (по умолчанию выключен), миграция `20261226090000_favorites.sql` на проде применена.** Клиентские маршруты — [CLIENT_AND_AUTH_FLOWS](CLIENT_AND_AUTH_FLOWS.md#избранное); типы — [@shared-client/favorites](../../packages/shared-client/src/favorites.ts); правила — [FAVORITES](../FAVORITES.md).

Владелец видит только числа, без имён и контактов клиентов. Шлюз, `Cache-Control: private, no-store` и 503 `service_unavailable` до auth — как у клиентских маршрутов. RPC `business_favorite_stats(p_biz)` (service role) с `biz_id` текущего бизнеса.

<!-- api-contract: GET /api/dashboard/favorites -->
### GET `/api/dashboard/favorites`

| Часть | Контракт |
| --- | --- |
| Доступ | Руководитель текущего бизнеса ([getBizContextForManagers](../../apps/web/src/lib/authBiz.ts)) |
| Вход | Без query |
| Успех | `S(BusinessFavoriteStats)` — `{ total, branches: [{ branchId, count }] }`; `total` — разные клиенты, у которых в избранном хоть один филиал бизнеса; филиалы с 0 не перечисляются |
| Ошибки | 503; 401/403 контекста; 503 `favorite_busy`; 500 |

**Главная кабинета.** `GET /api/dashboard/overview` (и общий загрузчик страницы) отдаёт `favoritesTotal: number | null`: `null`, если флаг выключен или чтение не удалось (страница не падает, ошибка уходит в лог).

Источники: [routes](../../apps/web/src/app/api/dashboard/favorites/route.ts), [HTTP](../../apps/web/src/lib/favorites/favoritesHttp.ts), [service](../../apps/web/src/lib/favorites/favoritesService.ts), [тесты](../../apps/web/src/__tests__/lib/favorites/favoritesRoutes.test.ts), [SQL-тесты](../../scripts/test-favorites-db.mjs).

## Напоминания о повторном визите

**Статус (10 декабря 2026): маршруты в коде за флагом `RETURN_REMINDERS_ENABLED` (по умолчанию выключен), миграции `20261226090100_return_reminders.sql` и `20261226090200_return_reminders_rpcs.sql` на проде применены.** Правила и шаблон WhatsApp — [RETURN_REMINDERS](../RETURN_REMINDERS.md); источники: [HTTP](../../apps/web/src/lib/returnReminders/returnRemindersHttp.ts), [планировщик](../../apps/web/src/lib/notifications/returnReminderPlanner.ts). Клиентские маршруты и ссылка `/rr/<token>` — [CLIENT_AND_AUTH_FLOWS](CLIENT_AND_AUTH_FLOWS.md#напоминания-о-повторном-визите-клиент-и-ссылка); типы — [@shared-client/returnReminders](../../packages/shared-client/src/returnReminders.ts).

Клиенту, у которого прошёл срок после последнего выполненного визита (`paid`), в 11:00 по времени бизнеса уходит одно напоминание с кнопкой «Записаться». Срок визита — минимальный по его услугам: личный ритм клиента (медиана промежутков, нужно ≥2 предыдущих визита с услугой, 7–120 дней), иначе срок услуги, иначе срок бизнеса по умолчанию (30 дней; пусто = «Только по срокам услуг»). Не отправляется при будущей записи в бизнесе, новом визите, отписке, выключенной функции, неактивном бизнесе или филиале; не чаще 1 раза в 30 дней от бизнеса и 2 раз в 7 дней от всех бизнесов одному клиенту.

Общее для всех маршрутов раздела:

- **Шлюз.** `RETURN_REMINDERS_ENABLED === 'true'`, иначе 503 `service_unavailable` **до** auth; сайт и приложение по этому ответу скрывают настройки (`isReturnRemindersUnavailable`).
- **Доступ.** Руководитель текущего бизнеса ([getBizContextForManagers](../../apps/web/src/lib/authBiz.ts)).
- **Ответы.** `S(value)` в camelCase, `Cache-Control: private, no-store`; записи — limiter `normal`. Сроки — целые 7..365 (`RETURN_REMINDER_DAYS_MIN` / `RETURN_REMINDER_DAYS_MAX`), иначе 400 `validation` («Срок — от 7 до 365 дней»).

| Причина | HTTP | `error` |
| --- | --- | --- |
| флаг выключен | 503 | `service_unavailable` |
| неверное тело или id пути | 400 | `validation` |
| нет сессии / нет доступа | 401 / 403 | `unauthorized` / `forbidden` |
| услуга не из бизнеса (`SERVICE_FORBIDDEN`) | 404 | `not_found` |
| `55P03` / `40001` / `PT409` | 503 | `return_reminder_busy` (+ `Retry-After: 5`) |
| прочее | 500 | `internal` |

<!-- api-contract: GET /api/dashboard/return-reminders -->
### GET `/api/dashboard/return-reminders`

| Часть | Контракт |
| --- | --- |
| Вход | Без query |
| Успех | `S(ReturnReminderDashboardResponse)` — `{ settings: { enabled, defaultDays: number \| null }, stats: { days: 30, sent, booked } }`; `booked` — из получивших напоминание за 30 дней, сколько создали запись в этом бизнесе (не отменённую) в течение 7 дней после него |
| Ошибки | 409 `business_mismatch`: необязательный заголовок `X-Kezek-Biz-Id` называет не текущий бизнес; 503; 401/403; 500 |

<!-- api-contract: PUT /api/dashboard/return-reminders -->
### PUT `/api/dashboard/return-reminders`

| Часть | Контракт |
| --- | --- |
| Вход | JSON strict `ReturnReminderSettingsBody` — `{ enabled?: boolean, defaultDays?: number \| null }`; пропущенные поля не меняются |
| Успех | `S(ReturnReminderSettingsResponse)` — `{ settings }`. Повторное включение начинает отсчёт заново: пропущенные за время выключения сроки не догоняются |
| Ошибки | 503; 400 `validation`; 401/403; 409 `business_mismatch`: необязательный заголовок `X-Kezek-Biz-Id` называет не текущий бизнес (ничего не меняется); 503 `return_reminder_busy`; 429; 500 |

<!-- api-contract: PUT /api/dashboard/services/[id]/return-reminder -->
### PUT `/api/dashboard/services/[id]/return-reminder`

| Часть | Контракт |
| --- | --- |
| Вход | `id` — UUID услуги бизнеса; JSON strict `ServiceReturnReminderBody` — `{ mode: 'business' \| 'days' \| 'off', days? }`; `days` обязателен только для `days` |
| Успех | `S(ServiceReturnReminderResponse)` — `{ returnReminder: { mode, days }, updated }`. Настройка применяется ко всей группе услуги (копии с тем же названием во всех филиалах), `updated` — число копий; новая копия наследует настройку группы |
| Ошибки | 503; 400 `validation`; 401/403; 404 `not_found`; 503 `return_reminder_busy`; 429; 500 |

**Карточка услуги.** Когда флаг включён, существующий `GET /api/dashboard/services/[id]` отдаёт `service.return_reminder: { mode, days }` (snake_case, как весь этот ответ; колонки читаются отдельным запросом — пока миграции нет, поле просто не появляется); при выключенном флаге поля нет.

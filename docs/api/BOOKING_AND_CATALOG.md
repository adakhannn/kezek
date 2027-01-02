# API: бронирования, филиалы, услуги, отзывы и профиль

Статус: reference. Владелец: engineering. Статическая сверка: **2026-11-01**. Runtime: **NOT_RUN**.

Этот справочник описывает 21 метод из соответствующих разделов прежнего общего справочника API. Контракт проверен по цепочке route → HTTP adapter → service → используемый validator; для расписания отдельно указана зависимость от SQL и флага. Наличие кода не доказывает, что миграции применены или что сценарий работает в развёрнутой среде. HTTP-запросы, тесты и изменения данных при подготовке документа не выполнялись.

Навигация: [общий справочник API](../../API_DOCUMENTATION.md), [индекс документации](../README.md), [текущий статус проекта](../PROJECT_STATUS.md), [правила проверок](../../TESTING_GUIDE.md). Этот документ не меняет приёмку WEB и не возобновляет закрытую кампанию.

## Методы и общие правила

| Метод | Доступ в обработчике | Локальный limiter |
| --- | --- | --- |
| `POST /api/quick-hold` | Bearer или cookie-сессия пользователя | `public` на сессию, адресный backstop ×20 (`perSession`, пакет 3B) |
| `POST /api/quick-book-guest` | Без пользовательской сессии | 30 / мин на адрес (пакет 3B; Turnstile и лимиты телефона/бизнеса в SQL) |
| `POST /api/bookings/[id]/mark-attendance` | Контекст управления бизнесом | `normal` |
| `POST /api/bookings/[id]/mark-own-visit` | Мастер этой записи, пока «Финансы» выключены | `normal` |
| `POST /api/bookings/[id]/correct-status` | Владелец бизнеса этой брони (cookie или Bearer) | 60 / мин |
| `POST /api/bookings/[id]/cancel` | Владелец брони или управление её бизнесом | Нет wrapper |
| `POST /api/bookings/[id]/review-link` | Мастер этой записи или управление её бизнесом (cookie или Bearer) | `normal` |
| `POST /api/bookings/[id]/telegram-reminders` | Гость с квитанцией: id брони — её ключ | `normal` |
| `POST /api/bookings/[id]/guest-cancel` | Гость с квитанцией и последними 4 цифрами телефона | `normal`; 10 попыток в час на запись |
| `GET /api/bookings/[id]/calendar` | Без входа: id брони — её ключ, как у квитанции | `publicRead` |
| `GET /api/bookings/[id]/history` | Управление бизнесом брони, администратор её филиала или её мастер | Нет wrapper |
| `GET` и `POST /api/bookings/[id]/move` | Управление бизнесом брони, администратор её филиала | `normal`; чтение — `read`, 90/мин |
| `POST /api/bookings/[id]/cancel-request` | Мастер брони (запрос, отзыв); управление бизнесом или администратор филиала (решение) | `normal` |
| `GET /api/bookings/cancel-requests` | Вход; что видно, решает SQL | Нет wrapper |
| `GET /api/bookings/to-decide` | Вход; что видно, решает SQL | Нет wrapper |
| `POST /api/bookings/internal` | Verified user + SQL authority конкретного бизнеса/филиала/сотрудника | Ingress normal + verified-user budget |
| `POST /api/branches/create` | Контекст бизнеса + его владелец или superadmin | `critical` |
| `POST /api/branches/[id]/delete` | Контекст бизнеса + superadmin | Нет wrapper |
| `POST /api/branches/[id]/schedule` | Контекст управления бизнесом | `normal` |
| `GET /api/branches/[id]/schedule` | Контекст управления бизнесом | Нет wrapper |
| `POST /api/services/create` | Контекст управления бизнесом | `normal` |
| `POST /api/services/[id]/update` | Контекст управления бизнесом | `normal` |
| `POST /api/services/[id]/delete` | Контекст управления бизнесом | Нет wrapper |
| `PUT /api/dashboard/services/[id]/masters` | Контекст управления бизнесом | `normal` |
| `POST /api/reviews/create` | Bearer мобильного приложения или cookie-сессия, собственная бронь | `normal` |
| `POST /api/reviews/update` | Bearer мобильного приложения или cookie-сессия, собственный отзыв | `normal` |
| `POST /api/profile/update` | Cookie-сессия | `normal` |
| `POST /api/profile/locale` | Bearer мобильного приложения или cookie-сессия | `normal` |
| `POST /api/user/update-phone` | Cookie-сессия | `auth` |

### Сессии и контекст бизнеса

В этой группе только `quick-hold` и `profile/locale` явно читают `Authorization: Bearer …` через [requestAuthContext.ts](../../apps/web/src/lib/requestAuthContext.ts). При непустом неверном Bearer-токене cookie fallback не используется. Остальные защищённые методы используют cookie-клиент из [supabaseHelpers.ts](../../apps/web/src/lib/supabaseHelpers.ts); наличие Bearer-заголовка само по себе не описывает поддерживаемую ими авторизацию.

«Контекст управления бизнесом» означает [getBizContextForManagers](../../apps/web/src/lib/authBiz.ts) и [resolver](../../apps/web/src/lib/bizContextResolver.ts): текущий бизнес, которым человек управляет (`businesses.owner_id` или роль `owner`), либо бизнес, который открыл администратор платформы. Точный порядок — [ADR](../BIZ_CONTEXT_RESOLVER_ADR.md#2-приоритеты-выбора-бизнеса). `biz_id` для административных операций берётся из этого контекста, а не из произвольного поля тела. Затем перечисленные management services используют серверный service-role клиент и собственные проверки принадлежности ресурсов.

Прямой вызов resolver бросает типизированную `BizAccessError`, и с 18 ноября (ARCH-05) [apiErrorHandler.ts](../../apps/web/src/lib/apiErrorHandler.ts) сопоставляет её по коду, а не по тексту: `NOT_AUTHENTICATED` — `401 / auth`, `NO_BIZ_ACCESS` — `403 / forbidden` с `details.code`, `SERVICE_UNAVAILABLE` (сервис авторизации недоступен) — `503 / service_unavailable`. Ошибки БД с понятным смыслом тоже сопоставляются по коду без текста БД: `42501` — 403, `23505`/`23503` — 409, `23502`/`23514`/`22P02` — 400. Остальные исключения по-прежнему классифицируются по тексту, но клиент видит этот текст, только если он написан для людей (сообщение словаря, русский текст кода) или является машинным кодом (`UNAUTHORIZED`); текст БД, сети и библиотек заменяется общим сообщением класса (ENG-47). Сервисы отдают при ошибке БД общее или конкретное сообщение словаря, а сырые `message`/`details`/`hint` пишут в серверный лог. Явные проверки доступа внутри services возвращают указанные ниже статусы.

### Ответы, JSON и ограничения частоты

Все перечисленные успешные ответы имеют HTTP **200**. [createSuccessResponse](../../apps/web/src/lib/apiErrorHandler.ts) помещает переданные данные в `data`; дополнительные поля attendance находятся в корне. Ответ без данных — `{"ok":true}`. Поле `data` не надо добавлять клиентским предположением.

Обычная ошибка имеет shape `{ ok: false, error: string, message?: string, details?: unknown }`. Дополнительно к перечисленным ошибкам возможен `500 / internal` для необработанных исключений. Формат невалидного JSON зависит от адаптера: `validateRequest` возвращает `400 / validation`, `req.json().catch(() => ({}))` передаёт пустое тело в ручную проверку, прямой `req.json()` передаёт исключение общему обработчику и может дать `500`. Источники: [apiValidation.ts](../../apps/web/src/lib/validation/apiValidation.ts), [apiErrorHandler.ts](../../apps/web/src/lib/apiErrorHandler.ts).

В [rateLimit.ts](../../apps/web/src/lib/rateLimit.ts) пресеты: public10/мин, publicRead300/мин, read30/мин, normal30/мин, critical5/мин, auth5/15мин; publicRead и read считает сам сервер в памяти, остальные — общий Redis; read, normal и critical для запроса с сессией считаются на сессию с адресным backstop ×20 (пакет 3B). С 2026-11-10 каждый wrapper получает обязательный стабильный routeId; HTTP methods имеют отдельные budgets, query и UUID не создают новый counter. Production требует Redis и подтверждённый trusted ingress для IP scope: missing/error дают503 до handler, превышение —429. Process fallback в production отсутствует. Детали — [RATE_LIMITING](../../RATE_LIMITING.md); эти значения не являются измерением ёмкости.

Limiter добавляет `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`; при отказе — HTTP `429`, `Retry-After` и shape `{ ok: false, error: "rate_limit_exceeded", message: string, retryAfter: number }`. «Нет wrapper» означает отсутствие `withRateLimit` именно в route, а не доказанное отсутствие внешних ограничений.

JSON-примеры ниже показывают форму данных; UUID, имена и даты условные. Они не являются командами для отправки в существующую среду.

## Бронирования

<!-- api-contract: POST /api/quick-hold -->
### POST `/api/quick-hold`

Источники: [route](../../apps/web/src/app/api/quick-hold/route.ts) → [HTTP](../../apps/web/src/lib/quickHoldHttpService.ts) → [service](../../apps/web/src/lib/quickHoldService.ts) → [atomic command adapter](../../apps/web/src/lib/bookingRequestService.ts) → [service-only SQL boundary](../../supabase/migrations/20261110123000_service_only_booking_commands.sql). Схемы: `quickHoldSchema` в [bookingSchemas.ts](../../apps/web/src/lib/validation/bookingSchemas.ts), [общие схемы](../../apps/web/src/lib/validation/schemas.ts), [доменная валидация](../../packages/core-domain/src/booking/validation.ts).

Контракт обновлён 2026-11-10; локальные unit/isolated SQL проверки выполнены, remote rollout не подтверждён этим справочником. Доступ: пользователь с проверенной Bearer или cookie-сессией; HTTP limiter `public` на сессию, адресный backstop ×20 (`perSession`, пакет 3B). Обязателен заголовок `Idempotency-Key` — UUID v4, созданный и сохранённый клиентом **до** отправки. Тело JSON:

| Поле | Обязательность и проверка |
| --- | --- |
| `biz_id`, `staff_id` | Обязательные UUID |
| `branch_id` | Необязательный UUID; без него атомарная SQL-команда выбирает первый активный филиал бизнеса по ID |
| `service_id` | UUID; обязателен, если нет непустого `services` |
| `services` | Необязательный массив `{ service_id: UUID, duration_min: positive integer, order_index?: integer >= 0 }`; переданный пустой массив отклоняет доменная проверка, даже при наличии `service_id` |
| `start_at` | Обязательная строка: `YYYY-MM-DDTHH:mm:ssZ`, с offset `+06:00` или `+0600`; дробные секунды схема не принимает. После regex домен проверяет разбираемость даты |
| `any_staff` | Необязательный boolean. `true` — клиент выбрал «Любой мастер»: `staff_id` — тот, кто был показан у этого времени, его пробуют первым. Он уже занят — команда под своей блокировкой берёт другого свободного мастера, который делает эти услуги, на то же время ([20261231730000](../../supabase/migrations/20261231730000_any_master_is_chosen_by_the_booking.sql)). Без поля — только `staff_id`, как у установленных версий приложения |
| `client_phone` | Необязательная строка E.164, `+996555123456`: номер клиента, если у аккаунта своего нет. Уходит в запись и в пустой профиль; номер, который в профиле уже есть, не меняет ([20261231670000](../../supabase/migrations/20261231670000_client_phone_before_booking.sql)) |
| `client_note` | Необязательная строка до 300 символов: пожелание к записи («позвоните перед визитом»). Пробелы и переносы строк сжимаются в один пробел, пустое не сохраняется; хранится в `bookings.client_note` (25.12.2026, [20261231760000](../../supabase/migrations/20261231760000_booking_client_note.sql)). В сравнение повтора не входит: повтор того же запроса с другим пожеланием отвечает той же записью, и в ней пожелание из последнего запроса; если его там нет, оно стирается. Видят клиент, владелец, администратор филиала и мастер; стирается вместе с именем и телефоном (удаление аккаунта, данных гостя, срок хранения) |

**У записи всегда есть телефон** (решение владельца от 23 декабря 2026). Номер берётся из запроса, затем из профиля, затем номер, с которым человек вошёл, затем подтверждённый WhatsApp. Нет ни одного — `400 / client_phone_required`: экран спрашивает номер и повторяет ту же запись. Сайт и приложение спрашивают его заранее, на последнем шаге; подтверждённый WhatsApp подставлен в поле.

Если `service_id` отсутствует, он подставляется из первого элемента `services`. Непустой `services`, в том числе из одного элемента, выбирает внутреннюю complex-ветку; без него используется single-service ветка. `order_index` по умолчанию равен индексу элемента. После auth и валидации HTTP создаёт service client и передаёт `authContext.user.id` отдельным `p_actor_id`; поля identity в JSON не определяют автора. SQL получает явного actor, не меняет JWT claims и записывает `client_id` сразу при INSERT. Создание, подтверждение, receipt и outbox выполняются одной транзакцией.

```json
{
  "biz_id": "11111111-1111-4111-8111-111111111111",
  "branch_id": "22222222-2222-4222-8222-222222222222",
  "service_id": "33333333-3333-4333-8333-333333333333",
  "staff_id": "44444444-4444-4444-8444-444444444444",
  "start_at": "2027-01-15T10:00:00+06:00"
}
```

Ответ:

```json
{
  "ok": true,
  "data": {
    "booking_id": "55555555-5555-4555-8555-555555555555",
    "confirmed": true,
    "staff_id": "44444444-4444-4444-8444-444444444444"
  }
}
```

`staff_id` — мастер, к которому записали: с `any_staff` он бывает не тем, что в запросе. У повтора записи, сделанной до 24 декабря 2026, поля нет.

Ошибки: `401 / auth`; `400 / validation` для identity headers, JSON/схемы/доменного входа и известных SQL validation errors; `400 / client_phone_required` и `400 / invalid_client_phone` (номер, по которому нельзя позвонить); `400 / booking_too_far_ahead` — день визита (часовой пояс бизнеса) позже сегодняшнего + 60 дней ([20261201090000](../../supabase/migrations/20261201090000_guest_booking_limits.sql), `booking_horizon_days()`); `409 / booking_slot_unavailable` — время заняли, мастер в это время больше не работает или не принимает онлайн; с `any_staff` — не свободен никто; `409 / booking_request_conflict` для повторного request ID с другим caller или эффективным payload; `409 / client_business_limit` и `409 / client_daily_limit` — [пределы записи](#пределы-записи-вошедшего-клиента); `503 / service_unavailable` для неопределённого результата/неизвестной SQL ошибки; `429` от limiter. После потери ответа/503 повторяются **тот же** ключ и payload: [durable receipt](../../supabase/migrations/20261110101000_atomic_booking_requests.sql) возвращает первоначальный результат. С `any_staff` мастер в идентичность запроса не входит: повтор с другим `staff_id` — та же попытка, второй записи не будет. Новый ключ означает новую попытку бронирования. HTTP успех подтверждает транзакцию и enqueue, а не внешнюю доставку уведомления.

#### Пределы записи вошедшего клиента

С 31.12.2026 ([20261231920000](../../supabase/migrations/20261231920000_booking_whatsapp_and_ai_limits.sql), [B-120](../BUGS.md)); у гостя свои пределы были и раньше ([ниже](#post-apiquick-book-guest)). Без них один человек мог занять все свободные часы мастера на 60 дней вперёд, и о каждой записи узнавали бы мастер и владелец. Проверяет сама SQL-команда под блокировкой аккаунта, до блокировки мастера; повтор уже подтверждённого запроса отвечает из receipt раньше проверки.

| Ошибка | Условие |
| --- | --- |
| `409 / client_business_limit` | У человека уже 5 будущих записей в этом бизнесе, сделанных онлайн (подтверждённые, оплаченные, действующий резерв) |
| `409 / client_daily_limit` | За календарный день (пояс бизнеса) он уже сделал онлайн 10 записей во всех бизнесах; отменённые тоже считаются |

- Не считаются записи, которые внёс сам бизнес (`bookings.created_via = 'staff'`), и места в живой очереди: у неё [свои пределы](../WALK_IN_QUEUE.md). Владелец, мастера и администраторы бизнеса записываются в нём без предела.
- Перенос не ограничен: второго времени он не занимает.
- Для пакета визитов исключения нет. Из курса в десять визитов клиент держит впереди пять и записывается дальше после каждого визита, или весь курс вносит бизнес.
- Код 409, а не 429: приложение, которое ещё не знает этих кодов, при 409 показывает слова сервера, а при 429 — «слишком много запросов». Слова сервера, сайта и приложения называют причину и что делать; бот в WhatsApp и Telegram говорит их же вместо ссылки на страницу.

Прямой `create_confirmed_booking` с anon/authenticated ключом запрещён: старая three-argument функция удалена миграцией [20261202090000](../../supabase/migrations/20261202090000_drop_legacy_create_confirmed_booking.sql) (до неё была отозвана у всех клиентских ролей), four-argument доступна только service role. Таким образом создание проходит через HTTP boundary с limiter; ключ service role остаётся только на сервере.

Время занимают подтверждённые и оплаченные брони и действующие резервы. Истёкший резерв время не держит: запись новой брони отменяет его в БД так же, как минутная очистка ([ENG-121](../../supabase/migrations/20261119100000_release_expired_holds_on_booking.sql)), поэтому `409 / booking_slot_unavailable` не возникает из-за резерва, который слоты уже показали свободным.

HTTP RPC deadline — 10 секунд, SQL lock timeout — 5 секунд, route maxDuration — 30 секунд. Timeout не доказывает rollback: клиент сохраняет request identity и повторяет ту же команду; сервер не делает внутреннего retry.

<!-- api-contract: POST /api/quick-book-guest -->
### POST `/api/quick-book-guest`

Источники: [route](../../apps/web/src/app/api/quick-book-guest/route.ts) → [HTTP](../../apps/web/src/lib/quickBookGuestHttpService.ts) → [service](../../apps/web/src/lib/quickBookGuestService.ts); `quickBookGuestSchema` в [bookingSchemas.ts](../../apps/web/src/lib/validation/bookingSchemas.ts) и [доменный validator](../../packages/core-domain/src/booking/validation.ts).

Контракт обновлён 2026-11-10. Доступ HTTP публичный; после валидации используется серверный service client, `p_actor_id = NULL`. Limiter: 30 / мин на адрес (пакет 3B, было `public` 10). Требуются `Idempotency-Key` UUID v4 и `X-Booking-Client-Token` — случайный секрет из 64 lowercase hex символов. Клиент сохраняет оба значения до POST; секрет не передаётся в логи. Формат `biz_id`, `staff_id`, `any_staff`, `service_id` / `services`, `start_at` совпадает с `quick-hold`, но **`branch_id` обязателен**. Необязательный заголовок `X-Kezek-Locale` (`ru`, `ky`, `en`; иначе cookie `kezek_lang`) — язык записи: сохраняется в `bookings.client_locale`, на нём гость получает сообщения; в идентичность запроса не входит, неизвестное значение не отклоняет запись. Дополнительные поля:

| Поле | Проверка |
| --- | --- |
| `client_name` | Обязательная строка 2–100 символов; домен затем обрезает пробелы и требует непустое имя |
| `client_phone` | Обязательная строка E.164 по `^\+[1-9]\d{7,14}$`; затем сервер нормализует номер ([normalizePhoneE164](../../packages/shared-client/src/validation.ts)): номера +996 — ровно 9 цифр после кода, иначе `400 / invalid_guest_phone`; другие страны принимаются |
| `client_email` | Необязательный email, максимум 255 символов, допускается `null`. Форма сайта его больше не спрашивает (23.12.2026): писем гостям нет; поле осталось для страниц, открытых раньше |
| `client_note` | Как у `quick-hold`: до 300 символов, необязательно |

```json
{
  "biz_id": "11111111-1111-4111-8111-111111111111",
  "branch_id": "22222222-2222-4222-8222-222222222222",
  "service_id": "33333333-3333-4333-8333-333333333333",
  "staff_id": "44444444-4444-4444-8444-444444444444",
  "start_at": "2027-01-15T10:00:00+06:00",
  "client_name": "Пример клиента",
  "client_phone": "+996555123456",
  "client_email": null
}
```

Ответ имеет тот же envelope: `{ ok: true, data: { booking_id: string, confirmed: true, staff_id?: string } }`. Филиал проверяется на принадлежность бизнесу и `is_active`. В отличие от `quick-hold`, `hold_complex_slot_guest` выбирается только при `services.length > 1`; иначе вызывается `hold_slot_guest`. Выбор ветки, confirm, receipt и enqueue выполняются внутри одной атомарной SQL-команды.

Лимиты гостевых записей ([20261201090000](../../supabase/migrations/20261201090000_guest_booking_limits.sql)) проверяет сама SQL-команда под advisory-блокировками телефона и бизнеса (до блокировки мастера); телефоны сравниваются в E.164; повтор уже подтверждённого запроса отвечает из receipt до проверки лимитов:

| Ошибка | Условие |
| --- | --- |
| `429 / guest_phone_business_limit` | У телефона уже 2 будущие активные (живой hold, confirmed, paid) гостевые записи в этом бизнесе |
| `429 / guest_phone_daily_limit` | С телефона за календарный день уже создано 3 гостевые записи во всех бизнесах (отмена лимит не возвращает) |
| `429 / guest_business_daily_limit` | Бизнес за день уже получил 50 гостевых записей; сервер пишет предупреждение в Sentry (`logWarn`, только biz_id) |
| `400 / booking_too_far_ahead` | День визита позже сегодняшнего + 60 дней |
| `400 / invalid_guest_phone` | Номер не похож на E.164 (8–15 цифр, +996 — ровно 9 национальных) |

Считаются только записи публичного гостевого пути: команда помечает их `bookings.source = 'guest'`; записи без клиента, которые вносит сам бизнес (ресепшен, приложение мастера, кабинет — `/api/bookings/internal`), гостевых лимитов не расходуют. День считается в часовом поясе бизнеса (`businesses.tz`, NULL = Asia/Bishkek). Сообщения на русском, `serverMessages` переводит их на ky/en; сайт и приложение показывают тексты своих словарей по коду. Клиентские записи (`quick-hold`) гостевыми лимитами не считаются, у них [свои](#пределы-записи-вошедшего-клиента); записи, созданные бизнесом (`/api/bookings/internal`), горизонтом не ограничены.

Капча Turnstile (пакет безопасности 2, [guestBookingCaptcha.ts](../../apps/web/src/lib/guestBookingCaptcha.ts), [turnstile.ts](../../apps/web/src/lib/turnstile.ts)) действует, только когда на сервере задан `TURNSTILE_SECRET_KEY`. Тогда после валидации тела новый запрос должен нести заголовок `X-Turnstile-Token` (токен виджета, action `guest_booking`); сервер проверяет его в Cloudflare siteverify (тайм-аут 3 с, hostname сайта или запроса, action). Если для этого `Idempotency-Key` и секрета гостя уже есть сохранённый ответ, токен не нужен: повтор получает тот же receipt. Недоступность Cloudflare — fail-open с предупреждением; лимиты выше продолжают действовать. Подробности и выключение — [OPERATIONS](../OPERATIONS.md#капча-turnstile-на-гостевой-записи).

| Ошибка | Условие |
| --- | --- |
| `400 / captcha_required` | Капча включена, запрос новый, заголовка `X-Turnstile-Token` нет |
| `400 / captcha_failed` | Cloudflare отклонил токен (неверный, истёкший, уже использованный) или hostname/action не совпали |

Ошибки: `400 / validation` для headers/JSON/схемы/доменных и известных SQL validation errors; `409 / booking_slot_unavailable` или `booking_request_conflict`; `503 / service_unavailable` при неопределённом результате или внутреннем отказе; `429` от limiter. Секрет гостевого запроса хешируется в receipt и привязывает replay к инициатору; тот же request ID с другим секретом или payload отклоняется. Поля `client_id`/`p_actor_id` в теле не переводят гостя в authenticated flow. После сетевого сбоя повторяют тот же ключ, секрет и payload. Команда либо фиксирует всю бронь с подтверждением и outbox, либо откатывается; отсутствие ответа всё равно требует replay, поскольку commit мог уже завершиться.

<!-- api-contract: POST /api/bookings/[id]/mark-attendance -->
### POST `/api/bookings/[id]/mark-attendance`

Сверено по исходникам и изолированным API/SQL-тестам 10 ноября 2026. Источники: [route](../../apps/web/src/app/api/bookings/[id]/mark-attendance/route.ts) → [HTTP](../../apps/web/src/lib/markAttendanceHttpService.ts) → [service](../../apps/web/src/lib/markAttendanceService.ts) → [атомарная команда](../../supabase/migrations/20261110130000_booking_attendance_command.sql).

Доступ: business manager context (cookie-сессия сайта); limiter normal. С `Authorization: Bearer` (мобильное приложение, O1, 26 ноября 2026) бизнес берётся из брони (service role), и пользователь должен им управлять по [managerAccessToBusiness](../../apps/web/src/lib/businessManagerAccess.ts): нет брони — 404 not_found, не управляет — 403 forbidden, ошибка чтения — 500, неверный токен — 401; у приложения нет cookie «текущего бизнеса». ID пути проверяется как UUID. Строгая [markAttendanceSchema](../../apps/web/src/lib/validation/schemas.ts) принимает только обязательный boolean attended. Сервер передаёт verified userId, bizId и bookingId service-only RPC; NULL actor или чужой бизнес запрещены в SQL.

Для изменения нужен hold/confirmed и start_at строго раньше момента команды. attended=true выбирает paid, false — no_show. Совпадающий финальный статус возвращает сохранённый receipt без нового списания. Противоположный финальный статус, cancelled, существующая противоречивая позиция ledger или использованная льгота требуют ручной финансовой проверки (409). Paid означает отметку посещения; команда не создаёт позицию смены или кассовый платёж.

Успех200 имеет корневые поля (без data): ok=true, status, promotion_applied, subscription_applied, promotion_info. Последнее — null либо объект с title, discount_percent, discount_amount, final_amount. Поля читаются из сохранённых promotion_applied/subscription_applied; точный повтор возвращает тот же результат, даже если пакет уже списан.

| Ошибка | Условие |
| --- | --- |
| 400 validation | Неверные UUID/JSON/тело либо ещё не наступившее время начала |
| 403 forbidden | Actor не руководитель этого бизнеса или booking принадлежит другому бизнесу |
| 404 not_found | Booking отсутствует |
| 409 validation | Несовместимый статус/ledger/льгота или конкурентное изменение (SQL `PT409`, например `BOOKING_FINANCIAL_REVIEW_REQUIRED` для брони со строкой смены; настоящий `40001` — так же). Ответ сразу, без повторов: до 20261226090600 отказ шёл как `40001`, PostgREST повторял транзакцию без конца, и запрос висел около двух минут и кончался 500 |
| 500 internal | Ошибка SQL/применения льготы, отсутствующая функция, неполный receipt или неизвестный исход операции |

Команда блокирует staff → booking в том же порядке, что Save/Close. Статус, применение пакета/акции и receipt входят в одну транзакцию. Ошибка применения льготы откатывает статус, остаток пакета и usage. Прямого UPDATE fallback нет; legacy status/apply RPC недоступны public/anon/authenticated/service_role и вызываются только внутренними owner-context SQL-командами. Сам endpoint не отправляет уведомлений. [Изолированный runner](../../scripts/test-attendance-command-isolated.mjs) проверяет настоящий overlap, ровно одно списание, actor/tenant/ACL и rollback; это не утверждение о deployment.

<!-- api-contract: POST /api/bookings/[id]/mark-own-visit -->
### POST `/api/bookings/[id]/mark-own-visit`

«Пришёл» у мастера, пока владелец держит раздел «Финансы» выключенным ([BUSINESS_SECTIONS](../BUSINESS_SECTIONS.md#финансы-выключены)): смены нет, а визит надо завершить. Источники: [route](../../apps/web/src/app/api/bookings/[id]/mark-own-visit/route.ts) → [HTTP](../../apps/web/src/lib/markAttendanceHttpService.ts) → [service](../../apps/web/src/lib/markAttendanceService.ts) → [SQL](../../supabase/migrations/20261231250000_sections_finance.sql).

Доступ: сессия (cookie или Bearer), limiter normal; бизнес берётся из записи. Тела нет: всегда «Пришёл». SQL `mark_booking_attendance_command` пускает только **действующего мастера самой записи**, только при выключенных «Финансах» и только для визита с того дня, когда раздел выключили (по времени бизнеса); руководитель по этому маршруту получает то же, что в mark-attendance с `attended: true`. «Не пришёл», отмена и чужие записи мастеру недоступны: это не обход [правил отмены](../design/CANCELLATION_AND_SECTIONS_DESIGN.md).

Успех — то же тело, что у mark-attendance; повтор безопасен. Строки смены и выручки нет. Пакет или акция применяются как у «Пришёл» на ресепшене, и их сумма (`final_amount`, `visit_amount`) сохраняется с визитом.

| Ошибка | Условие |
| --- | --- |
| 400 validation | Неверный UUID или визит ещё не начался |
| 401 / 403 forbidden | Нет сессии / запись не этого мастера |
| 404 not_found | Записи нет |
| 409 conflict | «Финансы» включены: визит завершается в смене (`ATTENDANCE_NEEDS_SHIFT`); или визит был до дня выключения, его отмечает руководитель (`ATTENDANCE_BEFORE_FINANCE_OFF`) |
| 409 validation, 500 | Как у mark-attendance |

<!-- api-contract: POST /api/bookings/[id]/correct-status -->
### POST `/api/bookings/[id]/correct-status`

«Исправить статус»: владелец меняет «Выполнено» на «Не пришёл» или обратно в течение суток после отметки, вместе с деньгами смены. Правила — [FINANCE_RULES](../FINANCE_RULES.md#исправление-статуса-визита). Источники: [route](../../apps/web/src/app/api/bookings/[id]/correct-status/route.ts) → [HTTP](../../apps/web/src/lib/bookingCorrectionHttpService.ts) → [service](../../apps/web/src/lib/bookingCorrectionService.ts) → `correct_booking_status_command` ([20261231660000](../../supabase/migrations/20261231660000_correct_booking_status.sql)).

Доступ: cookie-сессия или `Authorization: Bearer`; кто может, решает SQL: владелец бизнеса или супер-админ. Limiter — 60 в минуту: окно спрашивает заново после каждой набранной суммы. Лишние поля отклоняются.

| Поле | Значение |
| --- | --- |
| `attended` | `true` — «Выполнено», `false` — «Не пришёл» |
| `apply` | Без него ничего не меняется: ответ говорит, что изменится |
| `amount` | Стоимость визита до скидки, 0…100 000 000. Нужна, когда в ответе есть `sum`: визит входит в закрытую смену, и вернуть его прежним нельзя. Без неё ответ считается по прежней цене визита, иначе по прайсу |
| `payment_method` | `cash`, `card` или `transfer`; без него — как визит был оплачен раньше, иначе `cash` |
| `revision` | `shift.revision` из ответа, который видел владелец. Обязательна с `apply`, если меняются деньги смены |

Успех: `{ "ok": true, "data": {...} }`: `booking_id`, `status`, `applied`, `already` (статус уже такой, ничего не изменилось: повтор безопасен), `until` — до какого времени можно исправлять; `money`: `moved` (сумма ушла из смены или вошла в неё), `entered` (визит уже внесён в смену руками), `to_enter` (смена открыта, визит вносят как обычно), `none`; `benefit` — пакет или акция, которые вернулись или применились; `line` — строка смены, `restored` — её убрало прошлое исправление, и она возвращается такой же; `sum` — если сумму задаёт владелец: `base`, посчитанная цена до скидки (0 — цены нет); `shift` — день, состояние, `revision` и суммы `before` и `after`.

| Ошибка | Условие |
| --- | --- |
| 400 `validation`; `amount_invalid` | Неверный UUID или JSON; сумма или способ оплаты не подходят |
| 400 `amount_required` | Нет суммы: пакет или акция визита изменились, вернуть его прежним уже нельзя. Спросить ещё раз |
| 401 `auth`; 403 `forbidden`; 404 `not_found` | Нет сессии; не владелец; записи нет |
| 409 `correction_too_late` | Прошли сутки с отметки |
| 409 `correction_has_review` | Клиент оставил отзыв: он был |
| 409 `not_finished`, `booking_changed` | Визит не завершён; запись изменилась |
| 409 `booking_slot_unavailable` | Обратно на «Выполнено»: это время у мастера уже занято другой записью |
| 409 `shift_changed` | Смена изменилась после того, как её показали, или сумма больше не нужна: спросить ещё раз |
| 409 `package_cancelled`, `section_off` | Продажа пакета отменена; визит в закрытой смене, а «Финансы» выключены |
| 429; 503 `service_unavailable`; 500 `internal` | Лимит; смена занята или ответа нет, повторить; ошибка SQL |

Сообщения об исправлении никому не уходит; после «Выполнено» просьба об отзыве идёт как обычно, но не второй раз по одной записи. Проверки: [probe-correct-booking-status.sql](../../scripts/sql/probe-correct-booking-status.sql) (всё в откатываемой транзакции), [correctStatus.test.ts](../../apps/web/src/__tests__/api/bookings/correctStatus.test.ts).

<!-- api-contract: POST /api/bookings/internal -->
### POST `/api/bookings/internal`

Сверено по исходникам 2026-11-10. [Route](../../apps/web/src/app/api/bookings/internal/route.ts) → [HTTP](../../apps/web/src/lib/internalBookingHttpService.ts) → [command adapter](../../apps/web/src/lib/bookingRequestService.ts) → [SQL receipt](../../supabase/migrations/20261110133000_internal_booking_requests.sql). [Строгая схема](../../apps/web/src/lib/internalBookingSchema.ts), [browser adapter](../../apps/web/src/lib/internalBookingClient.ts).

Обязателен `Idempotency-Key` UUIDv4. Auth — проверенный bearer/cookie. Actor берётся только из auth; `client_id` означает клиента записи, не автора команды. Доступ имеют owner/business manager, admin выбранного филиала, активный назначенный сотрудник для своего staff_id, platform admin. С [20261231300000](../../supabase/migrations/20261231300000_business_administrators.sql) администратор филиала не передаёт `client_id` вообще (клиента записывают именем и телефоном), а мастер — только клиента, который уже записывался в этот бизнес; иначе `400 / booking_client_not_allowed`. Управление бизнесом передаёт и аккаунт, найденный по подтверждённому номеру или почте. Если администратор записывает на свою карточку мастера, это считается открытым номером клиента: сверх 50 в сутки — `429 / phone_limit`. Неавторизованные direct RPC и прямые записи в bookings запрещены.

Общие поля: `mode`, `biz_id`, `branch_id`, `staff_id`, `start_at` ISO datetime, `client_id` UUID/null, `client_name` строка до 100/null, `client_phone` строка до 32/null; необязательный `client_email` email до 254/null. `mode:"simple"` требует `service_id` UUID и `duration_min` 1..1440. `mode:"complex"` требует 1..20 элементов `services` с `service_id`, `duration_min` 1..1440 и optional `order_index` 0..19; SQL ограничивает общую длительность 1440 минут. Неизвестные поля отклоняются.

Успех: `{"ok":true,"data":{"booking_id":"00000000-0000-4000-8000-000000000001","confirmed":true}}`. В одной транзакции создаются запись, состав услуг, receipt и notification outbox. Повтор той же identity/actor/payload возвращает ту же запись. Изменённый автор или payload — 409 `booking_request_conflict`; занятый слот — 409; отсутствие полномочий — 403; invalid input/entity — 400; auth — 401; лимит — 429; limiter/DB/network uncertainty — 503. HTTP command deadline 10 секунд, SQL lock timeout 5 секунд, route maxDuration 30 секунд.

Browser сохраняет только request ID под хешем actor/action/payload в sessionStorage до подтверждённого ответа; payload/контакты/token туда не записываются. Потерянный ответ сохраняет identity для повторной попытки после перезагрузки вкладки. Новая вкладка/очищенное хранилище не восстанавливают утраченную identity. При недоступном хранилище POST не выполняется. Старые internal simple/complex RPC недоступны browser-ролям после этой миграции: rollout требует обновлённого клиента. Локальные mock/SQL проверки выполнены; deployed HTTP и реальные provider calls этим документом не подтверждаются.

<!-- api-contract: POST /api/bookings/[id]/cancel -->
### POST `/api/bookings/[id]/cancel`

Источники: [route](../../apps/web/src/app/api/bookings/[id]/cancel/route.ts) → [HTTP](../../apps/web/src/lib/bookingCancelHttpService.ts) → [route service](../../apps/web/src/lib/bookingCancelRouteService.ts) → клиент: [server cancellation](../../apps/web/src/lib/serverCancelBookingService.ts) (`cancel_booking`); бизнес: `cancel_booking_by_business` ([20261231160000](../../supabase/migrations/20261231160000_booking_events.sql)). Прямой вызов `cancel_booking` из сессии сотрудника или владельца после [20261231170000](../../supabase/migrations/20261231170000_cancel_booking_client_only.sql) отклоняется (`BOOKING_CHANGED`, 409). Правила и тексты — [BOOKING_CANCELLATION](../BOOKING_CANCELLATION.md).

Доступ: cookie-сессия либо `Authorization: Bearer` (мобильное приложение, O1, 26 ноября 2026; [createRequestSupabaseClient](../../apps/web/src/lib/requestAuthContext.ts)). Разрешён владелец брони (`client_id === user.id`) либо управляющий: с cookie — пользователь, чей management context подтверждает принадлежность брони бизнесу; с Bearer — владелец или admin бизнеса брони ([managerAccessToBusiness](../../apps/web/src/lib/businessManagerAccess.ts)), без cookie «текущего бизнеса». С 20261231200000 ещё и мастер своей брони, если владелец включил `booking_cancel_by = masters`, и администратор филиала: причина обязательна и с Bearer, мастеру — только до начала визита (`409 / cancel_request_not_possible`). `[id]` — UUID. Локального limiter wrapper нет.

Тело (16 декабря 2026, B-009): `{ "reason_code": "master_unavailable" | "client_asked" | "business_closed" | "mistake" | "other", "reason_text"?: string }`. `reason_text` нужен для `other`: 5–200 символов после обрезки пробелов; лишние поля отклоняются. Пустое тело или `{}` — причина не названа. Когда отменяет бизнес с cookie сайта, причина обязательна; с Bearer её может не быть — это версия приложения до изменения, в историю пишется «не указана». Когда отменяет клиент своей брони, причина не нужна и не сохраняется.

Успех: `{"ok":true}`; `booking_id`, `cancelled` и `already_cancelled` наружу не добавляются. Уже отменённая бронь возвращает тот же успех без повторной отмены.

Ошибки: невалидный UUID — `400 / validation`; бизнес с cookie без причины — `400 / cancel_reason_required`; неизвестный код, короткий или длинный текст, не JSON — `400 / cancel_reason_invalid` (ничего не отменено); отсутствие пользователя — **`403 / forbidden`**; брони нет или она чужая — `404 / not_found` (ответ один, и для отменённой тоже); мастер своей брони, которому владелец не дал отменять, — `403 / forbidden`. Отмена paid, записи с позицией смены или применённой льготой возвращает `409 / financial_reversal_required` с указанием обратиться в организацию для финансового возврата. Другой недопустимый статус — `409 / not_cancellable`, конкурентная смена принадлежности — `409 / booking_changed`. Клиент брони отменяет её только до начала (`start_at > now()`, R25-10, [20261125150000](../../supabase/migrations/20261125150000_client_cancel_cutoff.sql)): после начала — `409 / booking_already_started`; владелец, админ филиала, супер-админ и мастер брони отменяют и после начала (так же клиент, который сам управляет этим бизнесом). Прочие RPC-ошибки проходят общий mapper.

Эффекты: отмена пишет в `booking_events` автора, способ и причину; клиент получает причину и ссылку «Записаться снова», команда — кто отменил и почему. Проверяемый `cancel_booking` меняет только hold/confirmed; DB trigger записывает notification outbox в той же транзакции. Последующий dispatch повторяет enqueue с тем же ключом. Прямых UPDATE fallback нет. Shared SQL helper блокирует staff→booking и проверяет verified actor/точный филиал/назначенного сотрудника; browser DML таблицы отозван. Запись, о которой клиент уже оставил отзыв, не отменяется: `409 / not_cancellable` (`BOOKING_HAS_REVIEW`). Ошибка финансовой проверки не меняет статус, ledger, льготы и outbox. Саму бронь маршрут читает с service role (четыре поля): у администратора филиала нет и не должно быть политики чтения `bookings`, иначе номера и суммы открылись бы через REST. Право проверяется после чтения и ещё раз в SQL.

<!-- api-contract: POST /api/bookings/[id]/review-link -->
### POST `/api/bookings/[id]/review-link`

Источники: [route](../../apps/web/src/app/api/bookings/[id]/review-link/route.ts) → [HTTP](../../apps/web/src/lib/reviewRequests/reviewLinkHttpService.ts) → [сервис](../../apps/web/src/lib/reviewRequests/reviewLinkOnSite.ts); SQL `issue_review_request_token` ([20261212090100](../../supabase/migrations/20261212090100_review_requests.sql)). Аудит 2026-12-21, P28.

Зачем: просьба об отзыве доходит только при канале (приложение, Telegram, WhatsApp, e-mail), а у большинства клиентов его нет. Мастер показывает клиенту QR прямо на месте: кнопка «QR для отзыва» у визита, который начался или выполнен, в «Мои записи» мастера на сайте и на вкладке «Работа» в приложении (со следующей сборкой). Ссылка та же, что в просьбе ([REVIEW_REQUESTS](../REVIEW_REQUESTS.md)): `/r/<токен>`, без входа, один отзыв, 14 дней; в базе только SHA-256 токена, не больше пяти ссылок на визит.

Доступ: cookie-сессия или `Authorization: Bearer`. Мастер этой записи (`staff.user_id`) или тот, кто управляет её бизнесом ([managerAccessToBusiness](../../apps/web/src/lib/businessManagerAccess.ts)). Тело не нужно.

Успех: `{"ok":true,"data":{"url":"https://…/r/<токен>","expiresAt":"…"}}`.

Ошибки: невалидный UUID — `400 / validation`; без входа — `401`; брони нет — `404 / not_found`; чужая запись — `403 / forbidden`; визит ещё не начался, отменён или не состоялся (правило `visit_can_be_reviewed`, [20270102130000](../../supabase/migrations/20270102130000_review_at_the_visit_and_busy_elsewhere.sql)) или отзыв уже есть — `409 / conflict`; шестая ссылка — `429 / rate_limit`.

<!-- api-contract: POST /api/bookings/[id]/telegram-reminders -->
### POST `/api/bookings/[id]/telegram-reminders`

Источники: [route](../../apps/web/src/app/api/bookings/[id]/telegram-reminders/route.ts) → [HTTP](../../apps/web/src/lib/guestTelegramRemindersHttpService.ts) → [сервис](../../apps/web/src/lib/guestTelegramReminders.ts); таблица `booking_guest_telegram` ([20261231480000](../../supabase/migrations/20261231480000_guest_telegram_reminders.sql)). Аудит 2026-12-21, P10а.

Зачем: гость, записавшийся без входа, раньше не получал ни подтверждения, ни напоминания. Кнопка «Напоминания в Telegram» на его квитанции (`/booking/[id]`) вызывает этот маршрут и открывает бота по ссылке `https://t.me/<бот>?start=gr_<токен>`. Бот (вебхук, `/start gr_…` из личного чата, где `chat.id = from.id`) запоминает чат; дальше [ParticipantDataService](../../apps/web/src/lib/notifications/ParticipantDataService.ts) отдаёт гостю этот чат как подтверждённый Telegram, и подтверждение, напоминания и отмена приходят туда. Бот отвечает «Готово…» или, если ссылка устарела, просит нажать кнопку ещё раз.

Доступ: без входа. Ключ — id брони, как у самой квитанции: кто может открыть квитанцию, может и попросить ссылку. Только бронь гостя (`client_id is null`) в статусе hold/confirmed, которая ещё впереди. Лимит `normal`.

Тело не нужно. Успех: `{"ok":true,"data":{"url":"https://t.me/…","linked":false}}`; `linked` — чат уже подключён. Каждый вызов выдаёт новую ссылку на сутки, прежняя перестаёт работать; после подключения токен заменяется, так что скопированная ссылка не перенесёт напоминания в чужой чат. В базе хранится только SHA-256 токена.

Ошибки: невалидный UUID — `400 / validation`; брони нет — `404 / not_found` («Запись не найдена»); бронь клиента со входом, отменённая или прошедшая — `409 / conflict` («Напоминания в Telegram для этой записи недоступны»).

<!-- api-contract: POST /api/bookings/[id]/guest-cancel -->
### POST `/api/bookings/[id]/guest-cancel`

Источники: [route](../../apps/web/src/app/api/bookings/[id]/guest-cancel/route.ts) → [HTTP](../../apps/web/src/lib/guestCancelHttpService.ts) → `cancel_booking_by_guest` (только service role, [20270102100000](../../supabase/migrations/20270102100000_booking_price_and_guest_cancel.sql)). Кнопка — [GuestCancel](../../apps/web/src/app/booking/[id]/GuestCancel.tsx) на `/booking/[id]` (W-024).

Доступ: без входа. Ссылки мало, её могли переслать: нужны последние 4 цифры телефона, с которым записались. Только запись без аккаунта (`client_id is null`), до начала визита. Правила отмены те же, что у `cancel_booking`; в истории — клиент, заведению уходит обычное сообщение об отмене.

Тело: `{"phone_end":"0111"}`. Успех: `{"ok":true}`; повтор с теми же цифрами — тоже успех.

Лимиты: `normal` на адрес и 10 попыток в час на одну запись со всех адресов, чтобы цифры нельзя было подобрать.

Ошибки: невалидный UUID или не 4 цифры — `400 / validation`; записи нет или она сделана из аккаунта — `404 / not_found`; цифры не совпали — `409 / phone_mismatch`; визит начался — `409 / booking_already_started`; остальные — как у `POST /api/bookings/[id]/cancel`; попытки кончились — `429 / rate_limit`.

<!-- api-contract: GET /api/bookings/[id]/calendar -->
### GET `/api/bookings/[id]/calendar`

Источники: [route](../../apps/web/src/app/api/bookings/[id]/calendar/route.ts) → [HTTP](../../apps/web/src/lib/bookingCalendarHttpService.ts) → [событие](../../apps/web/src/lib/bookingCalendar.ts), [ics.ts](../../apps/web/src/lib/ics.ts); данные — `booking_receipt_public` ([20261231600000](../../supabase/migrations/20261231600000_guest_receipt_names_the_salon.sql)).

Зачем: кнопка «Добавить в календарь» на странице записи (`/booking/[id]`). Гостю без аккаунта это единственное напоминание, если он не подключил Telegram.

Доступ: без входа, id брони — её ключ, как у самой страницы. Ответ читается анонимной ролью из той же квитанции, поэтому имени и телефона клиента в нём нет. Лимит `publicRead`.

Успех: файл `text/calendar` с одним событием — услуги и салон в названии, время, адрес филиала, мастер, телефон салона, ссылка на запись, напоминание за 2 часа; `UID` постоянный, повторный файл обновляет событие. `Content-Disposition: inline`, `Cache-Control: private, no-store`. Язык — `X-Kezek-Locale`, затем cookie, по умолчанию русский.

Если запись уже отменена или визит прошёл (статус не hold и не confirmed) — `303` на страницу записи.

Ошибки: невалидный UUID — `400 / validation`; брони нет — `404 / not_found`; база не ответила — `500 / internal`.

<!-- api-contract: GET /api/bookings/[id]/history -->
### GET `/api/bookings/[id]/history`

Источники: [route](../../apps/web/src/app/api/bookings/[id]/history/route.ts) → [HTTP](../../apps/web/src/lib/bookingHistoryHttpService.ts) → [service](../../apps/web/src/lib/bookingHistoryService.ts) → `booking_history` ([20261231160000](../../supabase/migrations/20261231160000_booking_events.sql)).

Доступ: cookie-сессия или `Authorization: Bearer`. Читают владелец и admin бизнеса, администратор филиала и мастер этой брони, супер-админ — решает SQL. Клиенту истории нет: сторону и причину отмены он видит в `cancellation` своей записи. `[id]` — UUID. Локального limiter wrapper нет.

Успех: `{ "ok": true, "data": { "created_at": ISO, "events": [...] } }`, события от старых к новым: `id`, `at`, `kind` (`confirmed`, `restored`, `attended`, `no_show`, `cancelled`, `moved`, `staff_changed`, `cancel_requested`, `cancel_declined`, `cancel_withdrawn`), `actor_role` (`client`, `owner`, `admin`, `manager` (только в событиях до 18 декабря 2026), `branch_admin`, `master`, `platform`, `system`), `actor_name` или null (имя клиента не отдаётся), `via` (`client`, `cabinet`, `whatsapp`, `queue`, `shift`, `job`, `desk` — [планшет ресепшена](../RECEPTION_DESK.md)), `reason_code` и `reason_text` или null, у переноса — `old_start_at` / `new_start_at`, у смены мастера — `old_staff_name` / `new_staff_name`; перенос салоном (20261231220000) может нести и то и другое, причину и `client_told`, а отмена клиентом сразу после него — `after_move: true`. Изменения до 20261231160000 не записаны. С [20261231200000](../../supabase/migrations/20261231200000_booking_cancel_requests.sql) ещё `request` — открытый запрос «Не смогу принять» (`id`, `at`, `staff_name`, `mine`, `reason_code`, `reason_text`) или null — и `actions`: что читающий может сделать сейчас (`can_cancel`, `can_request`, `can_withdraw`, `can_decide`, с 20261231220000 — `can_move`); на базе без миграции оба null. С [20261231290000](../../supabase/migrations/20261231290000_booking_author.sql) ещё `created_by` — кто создал запись: `actor_role`, `actor_name` (у клиента null) и `via` (`client`, `cabinet`, `queue`); null у записей, созданных раньше. Это отдельное поле, а не событие списка: установленное приложение не встретит вид, которого не знает. С [20261231660000](../../supabase/migrations/20261231660000_correct_booking_status.sql) ещё `correction`: `{ to, until, allowed }`, пока завершённый визит можно исправить (`allowed` — читает владелец), иначе null; событие исправления — обычные `attended` или `no_show` с `correction: true`.

Ошибки: `401 / auth`; `400 / validation` (UUID); `404 / not_found` — брони нет или она чужая (ответ один); `500 / internal` — ошибка чтения.

<!-- api-contract: POST /api/bookings/[id]/cancel-request -->
### POST `/api/bookings/[id]/cancel-request`

Источники: [route](../../apps/web/src/app/api/bookings/[id]/cancel-request/route.ts) → [HTTP](../../apps/web/src/lib/bookingCancelRequestHttpService.ts) → [service](../../apps/web/src/lib/bookingCancelRequestService.ts) → `request_booking_cancel`, `withdraw_booking_cancel_request`, `decide_booking_cancel_request` ([20261231200000](../../supabase/migrations/20261231200000_booking_cancel_requests.sql)). Правила — [BOOKING_CANCELLATION](../BOOKING_CANCELLATION.md).

Доступ: cookie-сессия или `Authorization: Bearer`; роль проверяет SQL. Limiter `normal`. Лишние поля отклоняются.

| Тело | Кто | Что происходит |
| --- | --- | --- |
| `{ "action": "request", "reason_code", "reason_text"? }` | действующий мастер этой брони | открывается запрос, управляющие получают сообщение; бронь не меняется |
| `{ "action": "withdraw" }` | автор запроса | запрос отозван, неотправленное сообщение снято |
| `{ "action": "decline", "request_id" }` | управление бизнесом, администратор филиала | бронь остаётся, мастер получает сообщение |
| `{ "action": "accept", "request_id", "reason_code", "reason_text"? }` | они же | бронь отменена с причиной, как через `/cancel` |

Причина — как у `POST /api/bookings/[id]/cancel`. Успех: `{ "ok": true, "already": boolean }`; `already: true` — повтор того же шага, ничего не изменилось. Сообщение уходит сразу после ответа; что не ушло, отправит cron.

Ошибки: `400 / validation`; `400 / cancel_reason_required`, `cancel_reason_invalid`; `401 / auth`; `403 / forbidden`; `404 / not_found` (брони нет), `404 / cancel_request_not_found`; `409 / cancel_request_closed` — уже решено, бронь изменилась или визит начался; `409 / cancel_request_limit` — три ответа по этой брони уже были; `409 / cancel_request_not_possible` — визит начался, бронь закрыта или это талон живой очереди; `409 / financial_reversal_required` (запрос остаётся открытым); 429; `500 / internal`.

<!-- api-contract: GET /api/bookings/cancel-requests -->
### GET `/api/bookings/cancel-requests`

Источники: [route](../../apps/web/src/app/api/bookings/cancel-requests/route.ts) → [HTTP](../../apps/web/src/lib/bookingCancelRequestHttpService.ts) → `booking_cancel_requests_open`.

Доступ: cookie-сессия или `Authorization: Bearer`. `?biz_id=` — UUID. Управляющие получают все открытые запросы бизнеса, администратор филиала — своего филиала, мастер — свои; остальные — пустой список.

Успех: `{ "ok": true, "requests": [...] }`, до 200, ближайший визит первым: `id`, `booking_id`, `at`, `start_at`, `end_at`, `client_name`, `staff_name`, `branch_name`, `service_name_ru|ky|en`, `reason_code`, `reason_text`, `can_decide`, `mine`. Ошибки: `400 / validation`; `401 / auth`; `500 / internal`.

<!-- api-contract: GET /api/bookings/to-decide -->
### GET `/api/bookings/to-decide`

Источники: [route](../../apps/web/src/app/api/bookings/to-decide/route.ts) → [HTTP](../../apps/web/src/lib/scheduling/bookingsToDecide.ts) → `bookings_to_decide` ([20261231280000](../../supabase/migrations/20261231280000_close_day_with_bookings.sql)). Правила — [EXPLICIT_STAFF_SCHEDULES](../EXPLICIT_STAFF_SCHEDULES.md#закрыть-день-с-записями-решить-позже).

«Нужно решить»: подтверждённые записи на дни, когда их мастер не работает или филиал закрыт. Доступ: cookie-сессия или `Authorization: Bearer`. `?biz_id=` — UUID, `&staff_id=` — UUID, только один мастер. Управляющие получают записи бизнеса, администратор филиала — своего филиала; остальные, в том числе мастер, — пустой список.

Успех: `{ "ok": true, "bookings": [...], "total": number }`, до 20, ближайший визит первым: `id`, `start_at`, `end_at`, `timezone`, `client_name`, `staff_name`, `services: [{ name_ru, name_ky, name_en }]`, `staff_id`, `branch_name`, `queue` (талон живой очереди), `can_move`, `branch_closed` (причина — закрытый филиал; с миграции 20261231310000). Телефона нет. Ошибки: `400 / validation`; `401 / auth`; `500 / internal`, в том числе пока миграция не применена.

<!-- api-contract: GET /api/bookings/[id]/move -->
### GET `/api/bookings/[id]/move`

Источники: [route](../../apps/web/src/app/api/bookings/[id]/move/route.ts) → [HTTP](../../apps/web/src/lib/bookingMoveHttpService.ts) → [service](../../apps/web/src/lib/bookingMoveService.ts) → `booking_move_options` ([20261231220000](../../supabase/migrations/20261231220000_booking_move_by_business.sql)). Правила — [BOOKING_CANCELLATION](../BOOKING_CANCELLATION.md#перенос-записи-салоном).

Доступ: cookie-сессия или `Authorization: Bearer`; владелец, администратор бизнеса и администратор филиала записи. `?day=YYYY-MM-DD` — день в часовом поясе бизнеса. 90 запросов в минуту на сессию, отдельно от переноса.

Успех: `{ "ok": true, "data": { day, tz, start_at, end_at, staff, client_reachable, client_phone } }`. `staff` — `{ id, name, current, starts }`: мастер записи всегда первый, другие — только те, у кого в этот день есть время; `starts` — начала в ISO 8601. `client_reachable: false` — сообщение до клиента не дойдёт, его предупреждает салон; приложение, которое не открывали 60 дней, не считается. `client_phone` — `null`, если отвечаем администратору филиала, который не управляет бизнесом: номер он открывает в [своём кабинете](../ADMINISTRATOR.md#номера-клиентов).

Ошибки: `400 / validation`; `401 / auth`; `403 / forbidden`; `404 / not_found`; `409` — запись нельзя перенести, коды как у `POST`; `500 / internal`.

<!-- api-contract: POST /api/bookings/[id]/move -->
### POST `/api/bookings/[id]/move`

Источники: те же, команда `move_booking_by_business`. Доступ тот же. Limiter `normal`. Обязательный `Idempotency-Key` (UUID v4): повтор с тем же телом возвращает тот же ответ, второго переноса и второго сообщения нет.

| Поле | Значение |
| --- | --- |
| `start_at`, `staff_id` | новое начало (ISO 8601 со смещением) и мастер, обязательны; хотя бы одно отличается от записи |
| `reason_code`, `reason_text` | как у `POST /api/bookings/[id]/cancel`, причина обязательна |
| `cancel_request_id` | открытый «Не смогу принять», на который отвечает перенос |
| `client_told` | `true` — салон сам предупредил клиента; нужно при `move_client_unreachable` и `move_client_soon` |

Успех: `{ "ok": true, "data": { booking_id, start_at, end_at, staff_id, moved: true } }`. Сообщения уходят сразу после ответа; что не ушло, отправит cron.

Ошибки: `400 / validation` (тело, ключ, время в прошлом, нерабочее время, то же время и мастер), `cancel_reason_invalid`, `staff_service_mismatch`, дальше горизонта записи — код лимита; `401 / auth`; `403 / forbidden`; `404 / not_found`; `409 / booking_slot_unavailable`, `booking_changed`, `booking_request_conflict`, `cancel_request_closed`, `not_reschedulable`, `booking_already_started`, `financial_reversal_required`, `walk_in_reschedule_not_allowed`, `move_price_rises`, `move_client_unreachable`, `move_client_soon`; `429 / phone_limit` — администратор переносит запись на свою карточку мастера, а 50 номеров за сутки уже открыты; `503 / service_unavailable` — исход неизвестен, повторите с тем же ключом.

<!-- api-contract: POST /api/bookings/[id]/confirm -->
### POST `/api/bookings/[id]/confirm`

Сверено по исходникам и jest-тестам 26 ноября 2026 ([mobileManagerHttpService.test.ts](../../apps/web/src/__tests__/lib/mobileManagerHttpService.test.ts)); на развёрнутом окружении не выполнялось. Источники: [route](../../apps/web/src/app/api/bookings/[id]/confirm/route.ts) → [HTTP](../../apps/web/src/lib/mobileManagerHttpService.ts) → `confirm_booking` ([20261110123000](../../supabase/migrations/20261110123000_service_only_booking_commands.sql)).

Подтверждение записи в ожидании управляющим (O1: вкладка «Бизнес» приложения; сайт подтверждает тем же RPC из браузера). Auth — Bearer, иначе cookie. Разрешено владельцу или admin бизнеса брони ([managerAccessToBusiness](../../apps/web/src/lib/businessManagerAccess.ts), чтение брони service role); клиенту брони и мастеру — нет. `[id]` — UUID; тело не читается. Limiter `normal`.

Успех: `{"ok":true,"data":{"confirmed":true,"alreadyConfirmed":false}}`; уже confirmed — `alreadyConfirmed: true` без повторной команды. Ошибки: `401 / auth`; `400 / validation` (UUID); `404 / not_found` — брони нет; `403 / forbidden` — не управляет бизнесом или RPC отказал (`BOOKING_FORBIDDEN`); `409 / not_confirmable` — статус не hold (paid, no_show, cancelled); `409 / booking_changed` — бронь изменилась во время команды; `500 / internal` — ошибка чтения или неизвестная ошибка RPC; 429.

Эффекты: `confirm_booking` выполняется от имени пользователя (проверка доступа в SQL повторяется) и переводит hold → confirmed; DB trigger ставит уведомление `confirm` в outbox в той же транзакции, затем dispatch повторяет enqueue с тем же ключом. Push получают клиент, мастер, владелец и управляющие бизнеса ([notifications README](../../apps/web/src/lib/notifications/README.md#push-в-мобильном-приложении)).

## Филиалы

<!-- api-contract: POST /api/bookings/[id]/reschedule -->
### POST `/api/bookings/[id]/reschedule`

Источники: [route](../../apps/web/src/app/api/bookings/[id]/reschedule/route.ts) → [HTTP](../../apps/web/src/lib/bookingRescheduleHttpService.ts) → [service](../../apps/web/src/lib/bookingRescheduleService.ts) → `reschedule_booking_request` ([20261125150100](../../supabase/migrations/20261125150100_client_reschedule.sql)).

Доступ: cookie-сессия (веб-кабинет) или `Authorization: Bearer` (мобильное приложение); actor — проверенный пользователь сессии. Переносит только клиент своей брони. Обязательный `Idempotency-Key` (UUID v4); тело `{"start_at": ISO 8601 со смещением}`. Лимитер `public` (10/мин).

Успех: `{"ok":true,"data":{"booking_id","start_at","end_at","rescheduled":true}}`. Повтор того же ключа с тем же телом возвращает тот же ответ из квитанции (`booking_creation_requests`, пространство `reschedule:`+actor), без второго переноса; тот же ключ с другим временем, бронью или пользователем — `409 / booking_request_conflict`.

Ошибки: нет сессии — `401 / auth`; нет/невалидный ключ или тело — `400 / validation`; бронь не найдена — `404 / not_found`; не клиент брони (в том числе владелец) — `403 / forbidden`; запись уже началась — `409 / booking_already_started`; не confirmed — `409 / not_reschedulable`; paid, позиция смены, акция или абонемент — `409 / financial_reversal_required` (переносит организация); время занято — `409 / booking_slot_unavailable`; вне расписания, в прошлом, то же время, неактивные мастер/филиал/услуга, мастер больше не делает услугу — `400 / validation`; бизнес не принимает записи — `403 / business_not_bookable`; новое время позже сегодняшнего + 60 дней — `400 / booking_too_far_ahead` ([20261201090000](../../supabase/migrations/20261201090000_guest_booking_limits.sql)); таймаут, lock timeout, неизвестный исход — `503 / service_unavailable` (повторить с тем же ключом). Сообщения на русском, `serverMessages` переводит их на ky/en.

Эффекты: в одной транзакции блокируются staff, затем бронь; мастер, филиал, услуги и длительность (`end_at - start_at`) сохраняются, меняются `start_at`/`end_at`. Проверки как у клиентских hold: одобренный бизнес, активные филиал/мастер/услуги филиала, `_staff_performs_service`, начало в будущем, `schedule_contains_booking`, нет пересечения с confirmed/paid/живым hold мастера (своя бронь не мешает); затем trigger `check_explicit_schedule_booking` и constraint `no_overlap`. Trigger ревизии увеличивает `notification_revision`: ожидающие события старого времени устаревают, outbox получает `confirm` новой ревизии (команда вызывает `enqueue_booking_notification` и явно, идемпотентно). Время для выбора клиент берёт из `client_booking_move_starts(p_booking_id, p_day)` ([20261231640000](../../supabase/migrations/20261231640000_client_booking_move_starts.sql)): начала того же мастера в том же филиале на забронированную длительность, своя запись не мешает (запись 10:00–11:00 можно сдвинуть на 10:15). Отвечает клиенту брони и серверу (кнопки в Telegram), остальным — `BOOKING_NOT_FOUND`. Проверено jest-тестами сервиса/HTTP и изолированным SQL-набором `scripts/test-booking-requests-isolated.cjs`; на развёрнутом окружении не проверялось.

<!-- api-contract: POST /api/branches/create -->
### POST `/api/branches/create`

Источники: [route](../../apps/web/src/app/api/branches/create/route.ts) → [HTTP](../../apps/web/src/lib/branchCreateHttpService.ts) → [service и тип BranchCreateBody](../../apps/web/src/lib/branchCreateService.ts), [контактный validator](../../apps/web/src/lib/businessContacts.ts).

Необязательный заголовок `X-Kezek-Biz-Id` с другим бизнесом, чем текущий, — `409 / business_mismatch` до проверки доступа, филиал не создаётся.

Доступ: management context, затем отдельная проверка `businesses.owner_id` или `is_super_admin`; одной роли admin недостаточно. Нет ни одной из ролей — `403 / forbidden`; если доступ не подтверждён и одна из проверок упала (ошибка RPC/БД), — `503 / service_unavailable` (не «нет доступа»). Limiter `critical`. JSON parse failure заменяется `{}`; полноценной Zod-схемы тела нет.

| Поле | Текущая обработка |
| --- | --- |
| `name` | Обязательная строка, trim, непустая; отдельного ограничения 2–100 в service нет |
| `address` | Необязательная строка / `null` |
| `is_active` | Необязательно, по умолчанию `true` |
| `lat`, `lon` | Необязательные координаты; проверяются и конвертируются только когда обе не `null`/`undefined`; одна переданная координата не создаёт точку |
| `directory_links` | Необязательный объект со строками / `null`: `instagram`, `two_gis`, `google_maps`, `yandex_maps`; значения обрезаются, пустые становятся `null` |
| `contact_phone`, `contact_whatsapp` | Необязательные публичные телефоны; нормализация до `+digits` и проверка E.164 |
| `contact_email` | Необязательная строка / `null`; trim, lowercase, проверка email и длины до 254 |
| `website_url` | Необязательная HTTPS-ссылка / `null` |
| `inherit_business_contacts` | Наследование контактов включено, если значение не `false` |
| `city` | Необязательно: `osh`, `bishkek`, `other` или `null` — город для рейтинга мастеров ([RATINGS_V2](../RATINGS_V2.md)); без поля берётся по координатам (до 40 км от центра Оша или Бишкека, иначе `other`; без координат `null`). Другое значение — `400 / validation` |
| `schedule` | Необязательно: часы работы сразу вместе с филиалом, как в `POST /api/branches/[id]/schedule` — семь дней `{ day_of_week, intervals, breaks }` (`0` — воскресенье), каждый день один раз, хотя бы один день открыт. Другое значение — `400 / validation`, филиал не создаётся |

```json
{
  "name": "Центральный филиал",
  "address": "Пример адреса",
  "is_active": true,
  "inherit_business_contacts": true,
  "directory_links": {"instagram": null, "two_gis": null, "google_maps": null, "yandex_maps": null}
}
```

Обычный успех: `{ ok: true, data: { id: string } }`; полного объекта филиала в ответе нет. При этом service возвращает `data?.id` без дополнительной проверки, поэтому его TS-тип допускает `null`/`undefined` и отсутствие `id` в сериализованном ответе. Создаётся одна запись `branches` текущего бизнеса. При отсутствии явных непустых directory links и других филиалов service может взять ссылки из первой заявки регистрации данного бизнеса.

С `schedule` часы сохраняет та же команда `replace_branch_schedule` сразу после филиала, а в ответе появляется `schedule_saved`: `true` или `false`. При `false` филиал уже создан, часы нужно задать на его странице (форма говорит об этом). Без `schedule` поля в ответе нет: приложение прежней сборки задаёт часы отдельным экраном.

Ошибки: права — `403 / forbidden`; имя, координаты, контакты и обычные ошибки insert — `400 / validation`; распознанный `BRANCH_LIMIT_REACHED:` с двумя числовыми значениями — `409 / conflict`; общие ошибки context и `429`. TypeScript-тип не заменяет runtime-схему: неверный тип некоторых полей может привести к исключению вместо `400`.

<!-- api-contract: POST /api/branches/[id]/delete -->
### POST `/api/branches/[id]/delete`

Источники: [route](../../apps/web/src/app/api/branches/[id]/delete/route.ts) → [HTTP](../../apps/web/src/lib/branchDeleteHttpService.ts) → [проверка роли](../../apps/web/src/lib/branchDeleteRouteService.ts) → [delete service](../../apps/web/src/lib/branchDeleteService.ts).

Доступ: management context и **superadmin** (не superadmin — `403 / forbidden`; сбой проверки `is_super_admin` — `503 / service_unavailable`). `[id]` — UUID, тело не используется; локального limiter wrapper нет. Это физическое удаление, а не установка `is_active: false`.

Удаляет одна команда БД `delete_branch_without_history` в одной транзакции (DB-14, ARCH-08): филиал должен принадлежать текущему бизнесу, в нём не должно быть активных сотрудников и услуг и пакетов на его услуги (`BRANCH_IN_USE`), а также истории — записей (любых, в том числе отменённых), смен, опубликованных графиков, переводов, использованных акций, рефералов и неактивных сотрудников с историей (`BRANCH_HAS_HISTORY`).

Успех: `{"ok":true}`; вместе с филиалом удаляются неактивные сотрудники без истории (как ENG-69), старые правила графика, назначения и неактивные услуги, часы, админы и неиспользованные акции. Записи, смены и использование акций не удаляются никогда; филиал с историей нужно сделать неактивным. Внешние ключи истории — NO ACTION, поэтому удалить такой филиал нельзя и в обход маршрута.

Ошибки: отсутствие superadmin — `403 / forbidden`; невалидный UUID или чужой филиал — `400 / validation`; `409 / conflict` с `details.code` `BRANCH_IN_USE` или `BRANCH_HAS_HISTORY`; прочий отказ БД — `500 / internal` без текста БД. Дополнительно действуют общие ошибки context.

<!-- api-contract: POST /api/branches/[id]/schedule -->
### POST `/api/branches/[id]/schedule`

Источники: [route](../../apps/web/src/app/api/branches/[id]/schedule/route.ts) → [HTTP](../../apps/web/src/lib/branchScheduleHttpService.ts) → [SQL replace_branch_schedule](../../supabase/migrations_archive/20260918130000_explicit_staff_schedules.sql).

Доступ: management context; `[id]` — UUID; limiter `normal`. Тело: `{ schedule: Array<{ day_of_week: number, intervals: Array<{start: string, end: string}>, breaks: Array<{start: string, end: string}> }> }`. Нумерация дней здесь `0` — воскресенье, `1` — понедельник, …, `6` — суббота. Время интервалов задаётся строками `HH:mm`; это недельные часы, не UTC timestamps.

```json
{
  "schedule": [
    {"day_of_week": 0, "intervals": [], "breaks": []},
    {"day_of_week": 1, "intervals": [{"start": "09:00", "end": "18:00"}], "breaks": [{"start": "13:00", "end": "14:00"}]},
    {"day_of_week": 2, "intervals": [], "breaks": []},
    {"day_of_week": 3, "intervals": [], "breaks": []},
    {"day_of_week": 4, "intervals": [], "breaks": []},
    {"day_of_week": 5, "intervals": [], "breaks": []},
    {"day_of_week": 6, "intervals": [], "breaks": []}
  ]
}
```

Часы заменяет одна функция `replace_branch_schedule`: проверяет право actor, активный филиал текущего бизнеса, ровно семь уникальных дней `0..6` и каждый день через `schedule_validate_day`, затем — конфликты с действующими записями мастеров, чей график станет короче.

Успех: `{"ok":true}`. `SCHEDULE_BOOKING_CONFLICT` — `409 / validation` со [списком записей](BUSINESS_WORKFLOWS.md#отказ-графика-из-за-записей), чужой, отсутствующий или выключенный филиал — `404 / not_found`, остальные ошибки RPC — `400 / validation`. Невалидный UUID — `400`; ошибки JSON/структуры могут попасть в общий handler; также общие ошибки context и `429`.

<!-- api-contract: GET /api/branches/[id]/schedule -->
### GET `/api/branches/[id]/schedule`

Источники: [route](../../apps/web/src/app/api/branches/[id]/schedule/route.ts) → [HTTP](../../apps/web/src/lib/branchScheduleHttpService.ts) → [getBranchSchedule](../../apps/web/src/lib/branchScheduleService.ts).

Доступ: management context; `[id]` — UUID. Тело и query-параметры не используются; limiter wrapper отсутствует. Проверяет филиал в текущем бизнесе, читает `branch_working_hours`, сортирует по `day_of_week`. Данные не дополняются автоматически до семи дней, допустим пустой массив. Этот GET не выбирает отдельную V2-ветку.

```json
{
  "ok": true,
  "data": {
    "schedule": [
      {"day_of_week": 1, "intervals": [{"start": "09:00", "end": "18:00"}], "breaks": []}
    ]
  }
}
```

Ошибки: `400 / validation` для UUID или ошибок query; `404 / not_found` для отсутствующего/чужого филиала; общие ошибки context. Записи расписания этот handler не изменяет.

## Услуги

<!-- api-contract: POST /api/services/create -->
### POST `/api/services/create`

Источники: [route](../../apps/web/src/app/api/services/create/route.ts) → [HTTP](../../apps/web/src/lib/serviceCreateHttpService.ts) → [service и ServiceCreateBody](../../apps/web/src/lib/serviceCreateRouteService.ts).

Типовые услуги (аудит P15б, 21.12.2026): пока у бизнеса нет услуг, страница «Услуги» предлагает список по его категориям ([serviceTemplates](../../packages/shared-client/src/serviceTemplates.ts), шесть категорий `public.categories`). Отмеченные создаются этим же маршрутом по одной, с `active: false` и всеми активными филиалами; цена и время — только пример, клиенты видят услугу после проверки и включения владельцем. Сбой останавливает добавление, уже созданные остаются. В приложении то же на пустом экране «Услуги» — со следующей сборкой.

Доступ: management context; limiter `normal`. `req.json()` при ошибке превращается в `{}`. Валидация ручная; наличие других service-схем в репозитории не делает их частью этого route.

| Поле | Текущая проверка / значение по умолчанию |
| --- | --- |
| `name_ru` | Обязательная строка, trim и непустое значение; сервер здесь не проверяет UI-диапазон 2–100 |
| `name_ky`, `name_en` | Необязательные строки / `null`; trim, пустое и отсутствие становятся `null` |
| `duration_min` | После `Number(...)` целое `>= 1`; numeric string также может пройти |
| `price_from`, `price_to` | После `Number(...)` конечные числа `>= 0`; порядок проверяется, только когда оба положительны |
| `active` | Необязательно, по умолчанию `true` |
| `branch_ids` | Список филиалов; ложные значения фильтруются, дубликаты удаляются; итоговый размер 1–100 |
| `branch_id` | Fallback для одного филиала, если после обработки `branch_ids` список пуст |
| `audience` | Необязательно: `women`, `men` или `all` (по умолчанию `all`) — для кого услуга ([AUDIENCE_SPLIT](../AUDIENCE_SPLIT.md)); пишется в каждую копию. Другое значение — `400 / invalid_audience` |
| `specialty` | Необязательно: slug специальности для рейтинга мастеров (`hair`, `barber`, `nails`, `brows_lashes`, `cosmetology`, `massage`, `makeup`, `other`, [RATINGS_V2](../RATINGS_V2.md)) или `null`; пишется в каждую копию как `services.specialty_id`. Другое значение — `400 / invalid_specialty` |
| `staff_ids` | Необязательно: мастера, которые делают услугу (до 200 UUID; иначе `400 / validation`). Каждый активный мастер этого бизнеса получает копию услуги своего филиала (`service_staff`), остальные id пропускаются. Без поля услугу пока никто не делает |

Филиалы должны существовать в текущем бизнесе; отдельного требования `is_active` в выборке service нет. `price_from` и `price_to` следует передавать явно числами: coercion не является полной схемой типов.

```json
{
  "name_ru": "Стрижка",
  "name_ky": null,
  "name_en": null,
  "duration_min": 30,
  "price_from": 500,
  "price_to": 800,
  "active": true,
  "branch_ids": ["22222222-2222-4222-8222-222222222222"]
}
```

Ответ:

```json
{
  "ok": true,
  "data": {
    "count": 1,
    "ids": ["33333333-3333-4333-8333-333333333333"],
    "masters_linked": 1
  }
}
```

`masters_linked` — сколько мастеров теперь делают услугу; `null` — услуга сохранена, а мастеров записать не удалось: их отмечают на странице услуги.

Эффект: отдельная строка `services` на каждый выбранный филиал. Это не одна услуга с массивом филиалов в одной записи. Ошибки тела, филиалов и insert — `400 / validation`; для отсутствующих филиалов возможно `details.missing`. Дополнительно общие ошибки context, неожиданных типов и `429`. Полного объекта услуги или единственного `id` ответ не обещает.

<!-- api-contract: POST /api/services/[id]/update -->
### POST `/api/services/[id]/update`

Источники: [route](../../apps/web/src/app/api/services/[id]/update/route.ts) → [HTTP](../../apps/web/src/lib/serviceUpdateHttpService.ts) → [service и ServiceUpdateBody](../../apps/web/src/lib/serviceUpdateRouteService.ts).

Доступ: management context; limiter `normal`. `[id]` проверяется на наличие, но отдельной UUID-проверки в HTTP adapter нет. Это **полная форма изменения группы**, а не PATCH одного поля.

Нужно передать `name_ru` (непустая строка после trim), `duration_min` (именно число, целое `>= 1`), `price_from`, `price_to` (именно конечные числа `>= 0`, `price_to` не меньше `price_from`, как требует ограничение БД) и непустой `branch_ids` либо fallback `branch_id`. `name_ky` / `name_en` допускают `null`, при отсутствии очищаются. Передавайте `active` явно: service использует `!!body.active`, поэтому отсутствие **выключает** услугу. `branch_ids: []` не переключается на `branch_id`; этот update также не повторяет create-ограничение в 100 филиалов и его deduplication. Поле `service_id`, присутствующее в TS-типе, service не использует.

Необязательное `specialty` (slug специальности или `null` — без специальности, [RATINGS_V2](../RATINGS_V2.md)) записывается во всю группу и в добавленные филиалы; без поля специальность группы не меняется, неизвестный slug — `400 / invalid_specialty` (команда `update_service_group` с `p_specialty`, [20261210090200](../../supabase/migrations/20261210090200_service_specialties.sql)).

Необязательное `audience` (`women` / `men` / `all`, [AUDIENCE_SPLIT](../AUDIENCE_SPLIT.md)) записывается во всю группу и в добавленные филиалы; без поля аудитория группы не меняется (добавленные копии получают её). Другое значение — `400 / invalid_audience` до вызова команды. Сайт отправляет поле, только когда салон «всем»: у салона для одной стороны действующая аудитория услуг — аудитория салона.

Пример полного тела — как в create выше. Успех: `{"ok":true}`, без обновлённого объекта.

Всю правку выполняет одна SQL-команда [`update_service_group`](../../supabase/migrations/20261119130000_service_group_update_command.sql) (с `p_audience` — [20261209090000](../../supabase/migrations/20261209090000_audience_split.sql)) в одной транзакции (ARCH-07). Она проверяет target `[id]` в бизнесе и блокирует **все услуги этого бизнеса с исходным `name_ru` target**. Затем обновляет выбранные филиалы, добавляет отсутствующие записи и удаляет отвязанные. Отвязанная копия, на которую ссылаются брони или план пакета визитов, выключается (`active: false`), как при удалении услуги. Это групповая операция по совпадению имени, а не изменение единственной строки `[id]`. Одновременные правки одной услуги ждут друг друга.

Ошибки: вход и нарушение ограничений БД — `400 / validation`; target не найден или чужой — `403 / forbidden`; отсутствующие или чужие филиалы — `403 / forbidden` с `details.missing`; будущие неотменённые брони (обычные или комплексные) в отвязываемых филиалах — `409 / conflict` с `details.branches`; правка, ждавшая другую дольше 5 секунд, — `503 / service_unavailable`; прочий сбой команды — `500 / internal`; общие ошибки context и `429`. Любая ошибка означает, что не сохранено ничего.

<!-- api-contract: PUT /api/dashboard/services/[id]/masters -->
### PUT `/api/dashboard/services/[id]/masters`

Источники: [route](../../apps/web/src/app/api/dashboard/services/[id]/masters/route.ts) → [HTTP](../../apps/web/src/lib/serviceMasterHttpService.ts).

Выполняет ли мастер услугу (аудит M19). Тело: `{ staff_id: uuid, enabled: boolean }` — желаемое состояние, повтор ничего не меняет. Услуга и мастер ищутся внутри бизнеса из контекста. Включить можно только активного мастера того же филиала; выключить — любого. Сайт входит по cookie, приложение — по Bearer-токену. Успех: `data: { enabled }`.

Ошибки: `400 / validation`; услуга или мастер не найдены либо чужие — `404 / not_found`; мастер неактивен или из другого филиала — `409 / conflict` с `details.code = STAFF_NOT_IN_BRANCH`; необязательный заголовок `X-Kezek-Biz-Id` называет не текущий бизнес — `409 / business_mismatch`, ничего не меняется; сбой БД — `500 / internal`; общие ошибки context и `429`.

<!-- api-contract: POST /api/services/[id]/delete -->
### POST `/api/services/[id]/delete`

Источники: [route](../../apps/web/src/app/api/services/[id]/delete/route.ts) → [HTTP](../../apps/web/src/lib/serviceDeleteHttpService.ts) → [service](../../apps/web/src/lib/serviceDeleteRouteService.ts).

Доступ: management context; `[id]` проверяется на наличие, без отдельной UUID-схемы. Тело не используется; limiter wrapper отсутствует. Операция адресует одну строку услуги, в отличие от update группы по имени.

Блокирует удаление при `bookings.start_at >= now` и `status != cancelled`. Прошлые брони больше не удаляются (DB-14): услуга без истории удаляется, а услуга с записями (внешний ключ, `23503`) или проданная в пакете выключается (`active = false`) — записаться на неё нельзя, история сохраняется.

Успех: `{"ok":true}` или `{"ok":true,"archived":true}`, если услуга выключена вместо удаления. Ошибки: `404 / not_found` при результате проверки `Resource not found`; другие ошибки принадлежности — `403 / forbidden` с `details.currentBizId`; будущие неотменённые брони — `409 / conflict`, details `{ total, active, cancelled: 0, bookings }`, до пяти примеров; ошибка удаления или выключения — `400 / validation`; общие ошибки context/исключений.

## Отзывы

<!-- api-contract: POST /api/reviews/create -->
### POST `/api/reviews/create`

Источники: [route](../../apps/web/src/app/api/reviews/create/route.ts) → [HTTP](../../apps/web/src/lib/reviewCreateHttpService.ts) → [service и ReviewCreateBody](../../apps/web/src/lib/reviewCreateService.ts).

Доступ: Bearer мобильного приложения (C9, 26 ноября 2026; [createRequestSupabaseClient](../../apps/web/src/lib/requestAuthContext.ts)) или cookie-сессия; бронь должна принадлежать пользователю (`client_id`). Limiter `normal`. Тело: обязательные `booking_id` и `rating`; необязательный `comment: string | null`. `rating` — целое число от 1 до 5, иначе `400 / validation` до запроса к БД; UUID брони отдельно не проверяется. Новый отзыв принимается только для **своего оплаченного визита, который уже начался** (`status = paid`, `start_at <= now()`); то же правило держит политика `reviews_insert_self` (`public.can_review`, DB-13). `client_id` и `created_at` выставляет БД.

```json
{
  "booking_id": "55555555-5555-4555-8555-555555555555",
  "rating": 5,
  "comment": "Всё прошло вовремя"
}
```

При отсутствии отзыва создаётся строка; существующий отзыв того же пользователя для этой брони обновляется. Поэтому create имеет семантику create-or-update, а не гарантированный отказ при дубликате. При обновлении пропущенный `comment` становится `null`; обновляется `updated_at`.

```json
{
  "ok": true,
  "data": {
    "id": "66666666-6666-4666-8666-666666666666",
    "updated": false
  }
}
```

`updated: true` означает ветку обновления существующего отзыва. Ошибки: `401 / auth`; отсутствуют обязательные truthy-поля — `400 / validation`; бронь отсутствует или ошибка её query — `404 / not_found`; чужая бронь — `403 / forbidden`; визит не оплачен или не начался, либо вставку отклонила политика (`42501`) — `403 / forbidden` «Отзыв можно оставить только после визита»; существующий отзыв другого клиента или гонка двух отправок (`23505`) — `409 / conflict`; ошибка insert/update — `400 / validation`; `429` и общая обработка исключений/JSON. Полного объекта review в ответе нет. Триггеры/пересчёт рейтингов вне этой HTTP-цепочки здесь не проверены.

<!-- api-contract: POST /api/reviews/update -->
### POST `/api/reviews/update`

Источники: [route](../../apps/web/src/app/api/reviews/update/route.ts) → [HTTP](../../apps/web/src/lib/reviewUpdateHttpService.ts) → [service и ReviewUpdateBody](../../apps/web/src/lib/reviewUpdateService.ts).

Доступ: Bearer мобильного приложения или cookie-сессия (C9) и принадлежность существующего отзыва пользователю; limiter `normal`. Тело требует **`review_id` и `rating`** (целое 1–5, иначе `400 / validation`); срок правки не ограничен, `booking_id`, `client_id` и `created_at` клиент не меняет (`REVIEW_FIELD_READ_ONLY`), удалять отзывы клиентам нельзя; `comment` необязателен и при отсутствии/`null` очищается. `booking_id` не заменяет `review_id`. Полной runtime-схемы UUID/рейтинга/комментария здесь также нет.

```json
{
  "review_id": "66666666-6666-4666-8666-666666666666",
  "rating": 4,
  "comment": null
}
```

Успех: `{ ok: true, data: { id: string } }`. Обновляются `rating`, `comment`, `updated_at` в одной найденной строке. Ошибки: `401 / auth`; обязательные поля или ошибка update — `400 / validation`; отзыв отсутствует/ошибка его query — `404 / not_found`; чужой отзыв — `403 / forbidden`; `429`; общие JSON/необработанные ошибки.

## Профиль

<!-- api-contract: POST /api/profile/update -->
### POST `/api/profile/update`

Источники: [route](../../apps/web/src/app/api/profile/update/route.ts) → [HTTP](../../apps/web/src/lib/profileUpdateHttpService.ts) → [service и ProfileUpdateBody](../../apps/web/src/lib/profileUpdateService.ts).

Доступ: cookie-сессия; limiter `normal`. JSON читается напрямую, Zod-схемы нет. Все поля TypeScript-типа необязательные, но запрос имеет **заменяющую семантику**, поэтому пустое тело не означает «ничего не менять» (исключение — переключатели двух мессенджеров):

| Поле | Обработка |
| --- | --- |
| `full_name`, `phone` | Строка / `null`; trim, отсутствие и пустая строка становятся `null`; проверок длины имени и формата телефона здесь нет |
| `notify_email`, `notify_sms` | При отсутствии / `null` — `true`; TS ожидает boolean, полной runtime-проверки типа нет |
| `notify_whatsapp` | Сохраняется, только когда прислан и номер подключён (`whatsapp_phone` и `whatsapp_verified`). Не прислан — остаётся как был: страница может быть старше последнего переключения, поэтому сайт и приложение шлют его, только если его переключили на этой странице ([B-125](../BUGS.md)). Номер не подключён — тоже не меняется: иначе подключённый позже WhatsApp молчал бы ([B-126](../BUGS.md)) |
| `notify_telegram` | То же по `telegram_id` и `telegram_verified` |
| `notification_emails` | Необязательный `string[]`; при переданном truthy-значении, включая `[]`, вызывается `set_my_notification_email_preferences` с `target_enabled = notify_email`; HTTP/service не валидирует элементы |

```json
{
  "full_name": "Пример клиента",
  "phone": "+996555123456",
  "notify_email": true,
  "notify_sms": false,
  "notify_whatsapp": false,
  "notify_telegram": false,
  "notification_emails": []
}
```

Успех: `{"ok":true}`; объекта пользователя в ответе нет. Сначала читается `profiles` (что подключено), затем upsert, затем при необходимости RPC email preferences, затем `auth.updateUser` для metadata `full_name`. Подтверждённые Telegram, WhatsApp и Яндекс (`telegram_id`, `telegram_verified`, `whatsapp_phone`, `whatsapp_verified`, `yandex_id`) здесь не пишутся никогда, что бы ни лежало в user metadata.

Ошибки: `401 / auth`; чтение или upsert profile, email-preferences RPC — `400 / validation` (профиль, который не прочитался, не сохраняется вовсе: иначе человек увидел бы «Сохранено», а переключатели мессенджеров остались бы прежними); `429`; ошибки JSON/неподходящих типов и исключения — через общий handler. Возвращаемая ошибка `auth.updateUser` не проверяется, поэтому успешный ответ не доказывает синхронизацию metadata. Ошибка email RPC возможна после сохранения profile; общей транзакции нет. Здесь меняется `profiles.phone`, а не Auth phone, и не выполняется OTP-подтверждение.

<!-- api-contract: POST /api/profile/locale -->
### POST `/api/profile/locale`

Источники: [route](../../apps/web/src/app/api/profile/locale/route.ts) → [HTTP](../../apps/web/src/lib/profileLocaleHttpService.ts); [миграция](../../supabase/migrations/20261120120000_profile_preferred_locale.sql). Проверено чтением исходника и unit-тестом маршрута.

Доступ: `Authorization: Bearer <access token>` мобильного приложения, иначе cookie-сессия сайта ([requestAuthContext.ts](../../apps/web/src/lib/requestAuthContext.ts), `auth.getUser()`); при неверном Bearer-токене cookie не читается и ответ — `401`. Limiter `normal`. Сохраняет язык сайта или приложения текущего пользователя в `profiles.preferred_locale` — язык его уведомлений (FE-10). Тело — только язык:

```json
{"locale": "ky"}
```

`locale` — `ru`, `ky` или `en`. Необязательный `ifEmpty: true` — для языка, который никто не выбирал (язык браузера или телефона): он записывается, только пока `preferred_locale` пустой (условие в самом `UPDATE`), а ответ содержит язык, который теперь в профиле (`null`, если строки профиля нет). Любое другое значение флага — обычная запись. Старый сервер флаг не читает и пишет язык как обычно; приложение читает профиль перед отправкой, поэтому выбранный язык не теряется. Профиль определяет только сессия; другие поля тела не читаются. Service-role клиент обновляет одну колонку строки `profiles.id = user.id`; при отсутствии строки профиля ничего не создаётся и ответ остаётся успешным.

Успех: `{"ok":true,"data":{"locale":"ky"}}`. Ошибки: `401 / auth` без сессии или с неверным Bearer-токеном; `400 / validation` при неверном JSON или другом языке; `500 / internal` при ошибке update; `429`.

Вызывающие: [LanguageProvider](../../apps/web/src/app/_components/i18n/LanguageProvider.tsx) при выборе языка и [AuthStatusUpdater](../../apps/web/src/app/_components/AuthStatusWrapper.tsx) при загрузке и после входа, через [preferredLocaleSync](../../apps/web/src/lib/preferredLocaleSync.ts): fire-and-forget, 401 игнорируется, повтор для того же пользователя и языка отсекает маркер `localStorage`. Отправляется только язык, который этот человек выбрал в этом браузере (выбор без входа достаётся тому, кто войдёт следующим). Страница, открытая ссылкой `?lang=`, остаётся на языке ссылки и ничего не сохраняет. Во всех остальных случаях — язык браузера, выбор или язык другого аккаунта — сайт сначала читает `profiles.preferred_locale` и показывает язык аккаунта, а свой отправляет с `ifEmpty`, только когда в профиле языка нет и этот язык не остался от другого аккаунта. Мобильное приложение вызывает его с Bearer-токеном из [profileLocaleSync.ts](../../apps/mobile/src/i18n/profileLocaleSync.ts) при смене языка, а если запрос не дошёл или человек ещё не вошёл — после входа; дошедший выбор повторно не отправляется, выход из аккаунта завершает выбор; без выбора приложение само берёт язык профиля, а в профиль без языка отправляет язык телефона с `ifEmpty`; fire-and-forget, ошибки игнорируются.

<!-- api-contract: POST /api/profile/audience -->
### POST `/api/profile/audience`

Источники: [route](../../apps/web/src/app/api/profile/audience/route.ts) → [HTTP](../../apps/web/src/lib/profileAudienceHttpService.ts); миграции [20261209090000](../../supabase/migrations/20261209090000_audience_split.sql) и [20261231870000](../../supabase/migrations/20261231870000_everyone_is_a_choice.sql); правило — [AUDIENCE_SPLIT](../AUDIENCE_SPLIT.md). Проверено unit-тестом маршрута.

Доступ: `Authorization: Bearer <access token>` мобильного приложения, иначе cookie-сессия сайта (как `/api/profile/locale`); при неверном Bearer-токене cookie не читается и ответ — `401`. Limiter `normal`. Сохраняет сторону каталога, которую выбрал клиент, в `profiles.audience`. Тело — только выбор:

```json
{"audience": "men"}
```

`audience` — `women`, `men` или `all` (клиент выбрал «Всем», каталог показывает всё); поле обязательно. `null` присылают прежние сборки приложения, когда выбирают «Всем»: он сохраняется как `all`. Профиль определяет только сессия; другие поля тела не читаются. Service-role клиент обновляет одну колонку строки `profiles.id = user.id`; при отсутствии строки профиля ничего не создаётся и ответ остаётся успешным. `/api/profile/update` это поле не трогает.

Успех: `{"ok":true,"data":{"audience":"men"}}`. Ошибки: `401 / auth` без сессии или с неверным Bearer-токеном; `400 / invalid_audience` при неверном JSON, отсутствии поля или другом значении; `500 / internal` при ошибке update; `429`.

Вызывающие: выбор «Женщинам / Мужчинам / Всем» на главной сайта ([AudienceControls](../../apps/web/src/app/_components/AudienceControls.tsx), [AudienceMenu](../../apps/web/src/app/_components/home/AudienceMenu.tsx)) для вошедшего клиента, вместе с cookie `kezek_audience`; «Всем» — это `all` и в запросе, и в cookie. Гостевой выбор из cookie переносится в пустой профиль при первом серверном рендере каталога после входа ([clientAudience.ts](../../apps/web/src/lib/clientAudience.ts)); выбор в профиле главнее cookie.

## Рейтинг лучших мастеров

Правила — [RATINGS_V2](../RATINGS_V2.md) §3. Снимки замораживаются 1-го числа; таблицы снимков закрыты для клиентских сессий, маршруты читают их service role и заново проверяют согласие мастера и участие бизнеса. Источники: [HTTP](../../apps/web/src/lib/rankings/rankingsHttpService.ts), [чтение](../../apps/web/src/lib/rankings/rankingsReadService.ts), [миграция](../../supabase/migrations/20261210090300_staff_rankings.sql); [тесты](../../apps/web/src/__tests__/api/rankings.test.ts).

<!-- api-contract: GET /api/rankings -->
### GET `/api/rankings`

Публичный, без сессии; limiter `publicRead`; `Cache-Control: public, s-maxage=300`.

| Query | Значение |
| --- | --- |
| `period` | `month` (по умолчанию) или `year` |
| `start` | `YYYY-MM-01` месяца или `YYYY-01-01` года; без него — последний подсчитанный период этого вида |
| `city` | `osh` (по умолчанию), `bishkek`, `other` |
| `specialty` | обязательный slug: `hair`, `barber`, `nails`, `brows_lashes`, `cosmetology`, `massage`, `makeup`, `other` |

Успех: `{"ok":true,"data":{"period_kind","period_start","city","specialty","status","participants","items":[...]}}`. `status`: `published` — топ в `items`; `few_participants` — мастеров, прошедших порог, меньше `min_participants` (страница пишет «Рейтинг появится, когда наберётся больше мастеров»); `not_ready` — снимка периода нет (`period_start` = `null`, если не подсчитан ни один период). Элемент: `{place, staff_id, full_name, avatar_url, branch_id, business:{id,name,slug}, score, reviews_count, returning_share, clients_count}` (`score` 1–5 — отзывы, смешанные с возвращаемостью; `returning_share` — доля вернувшихся клиентов мастера в периоде 0–1 или `null` без клиентов; `clients_count` — клиентов в периоде), места 1–10 по возрастанию; мастер, отозвавший согласие, и бизнес, отключивший участие, не показываются (их место остаётся пустым). Ошибки: `400 / invalid_period`, `invalid_city`, `invalid_specialty`; `500 / internal`; `429`.

<!-- api-contract: GET /api/rankings/periods -->
### GET `/api/rankings/periods`

Публичный; limiter `publicRead`; тот же `Cache-Control`. Успех: `{"ok":true,"data":{"periods":[{"period_kind","period_start","computed_at","groups":[{"city","specialty","participants","reviews_count","published"}]}],"cities":["osh","bishkek","other"],"specialties":["hair",...],"rankingsOpen":false,"openCities":[]}}` — подсчитанные периоды, новые первыми (до 24 месяцев и 5 лет), и группы с хотя бы одним засчитанным отзывом. `rankingsOpen` (аудит P2) — есть ли город с публичным рейтингом (не меньше 10 одобренных бизнесов с отзывами, [rankingsOpen.ts](../../apps/web/src/lib/rankings/rankingsOpen.ts)); `openCities` — такие города. Приложение без `rankingsOpen: true` (и на старом сервере без поля) прячет входы в топ, как сайт прячет /top. Ошибки: `500 / internal`, `429`.

Публичный мастер на странице салона и в шаге выбора мастера получает `review_avg`, `review_count` и `badge` — лучшее место за 12 месяцев `{place, period_kind, period_start, city, specialty}` или `null` (RPC `staff_ranking_badges(uuid[])`, доступна anon; [чтение](../../apps/web/src/lib/rankings/rankingBadges.ts)).

## Шаг «Время»: какие функции отвечают

Сайт и приложение берут свободное время одним кодом — [slots.ts](../../packages/shared-client/src/slots.ts). Сетка 15 минут, услуга целиком помещается между записями и перерывами, начало не раньше чем через 30 минут. Мастер закрыл смену — клиенту его время на этот день больше не предлагается, команде — как прежде ([правило 11](../WALK_IN_QUEUE.md#правила)); запись и перенос со страницы, открытой раньше, отвечают, что время недоступно.

| Что выбрано | Функция |
| --- | --- |
| Мастер, одна услуга | `get_free_slots_service_day_v2` |
| Мастер, несколько услуг | `get_free_slots_complex_day_v1` с суммой длительностей |
| «Любой мастер» | `get_free_slots_any_master_v1(p_biz_id, p_branch_id, p_day, p_service_ids)` ([миграция](../../supabase/migrations/20261231710000_any_master_shares_the_work.sql)): каждое время один раз, у него — мастер. Мастер выполняет все услуги и свободен; из нескольких — тот, у кого меньше занятых минут в этот день, при равенстве порядок каждый день другой. До 60 мастеров, которые работают в этот день. Доступна anon |

`get_free_slots_page_v1` (страницы по 100 мест, порядок по id мастера) остаётся для установленных версий приложения, помощника владельца и чата записи, когда клиент назвал мастера. Время могли занять, пока человек подтверждает запись. С «Любым мастером» его запишут к другому свободному; если не свободен никто или мастер выбран, 409 `booking_slot_unavailable` возвращает к списку времени на сайте и в приложении.

## Свободное время для направления C «Ритм» (пакет S)

План — [CLIENT_REDESIGN_PLAN](../design/CLIENT_REDESIGN_PLAN.md), «Package S». Источники: [helpers S2](../../packages/shared-client/src/availability.ts), [сервис](../../apps/web/src/lib/publicAvailability.ts), [HTTP](../../apps/web/src/lib/publicAvailabilityHttp.ts), [специальности](../../apps/web/src/lib/publicSpecialties.ts), миграции [20261222090000](../../supabase/migrations/20261222090000_public_availability.sql) и [20261231720000](../../supabase/migrations/20261231720000_day_ribbon_of_large_branches.sql); [тесты маршрутов](../../apps/web/src/__tests__/api/public-availability.test.ts), SQL-сценарий 10 в [tests_critical_scenarios.sql](../../supabase/tests_critical_scenarios.sql).

**Гарантия.** Сайт вызывает `public.get_public_branch_times_v1`: каждое время дня один раз и отметка дня, когда кто-то работает. Время берётся из `public.get_public_branch_starts_v1` (строка на каждого мастера; её же читает живая очередь), а она вызывает генератор слотов шага «Время» (`get_free_slots_complex_day_v1`; для одной услуги — тот же генератор, что внутри `get_free_slots_service_day_v2`, с длительностью услуги и мастерами, которые её выполняют, `_staff_performs_service`) с шагом 15 минут, в часовом поясе бизнеса (`businesses.tz`, по умолчанию Asia/Bishkek), только старты позже `now() + 30 минут` (`BOOKING_MIN_LEAD_MIN`, [core-domain](../../packages/core-domain/src/schedule/constants.ts); тест сверяет его с SQL) и только в запрошенном филиале. Без услуги для мастера *m* берётся самая короткая подходящая услуга (активная, этого филиала, нужной специальности и стороны), которую он выполняет, поэтому показанное время — реальное начало этой услуги у этого мастера. Ложных «свободно» нет: показанное время в этот момент предлагает и шаг «Время». До 30 мастеров на филиал, как и в шаге «Время» (сначала мастера этого филиала). PostgREST отдаёт не больше 1000 строк и не сообщает, что обрезал ответ, поэтому наружу нельзя выпускать строки «мастер × время»: четыре дня десяти мастеров в них не помещаются, и последние дни выглядели бы выходными (B-059). Ответ считается как для анонимного посетителя (`private.online_hidden_staff(biz, null)`), заголовок `Authorization` не читается, поэтому одинаков для всех и кешируется CDN. SQL-сценарий 10 в CI доказывает равенство с `get_free_slots_page_v1` (все страницы, после 30-минутного фильтра) для одной услуги, двух услуг и специальности.

**Пока функции нет в базе** (миграция ещё не применена) оба маршрута свободного времени отвечают `503 / service_unavailable` «Свободное время сейчас недоступно, попробуйте позже», без ошибки в Sentry; клиенты в этом пакете их ещё не вызывают. `GET /api/public/specialties` и фильтр `specialty` каталога новых SQL-объектов не требуют.

**Время ответа без кеша** (локальный стек Supabase в Docker на Windows, `next dev`, каталог из 20 салонов: 25 филиалов, 8 мастеров, у одного филиала 14, 6 услуг, ~30 % слотов занято на 14 дней; 30 запросов подряд после прогрева): p95 / p50: главная, 20 салонов, сегодня — 957 / 640 мс; плитка специальности (hair, women) — 550 / 373 мс; салон, 2 услуги — 92 / 52 мс; `/days`, 1 услуга, «любой мастер» (14 мастеров) — 305 / 188 мс; `/days`, 2 услуги — 134 / 85 мс; `/specialties` — 84 / 49 мс. Цель `/days` ≤ 800 мс выполнена; цель главной ≤ 500 мс локально не выполнена: машина была загружена на 100 % CPU другими процессами, а цена — 3–7 мс на пару «мастер × день» в резолверах шага времени (их не меняли). В проде каталог меньше (3 бизнеса), а ответ кешируется CDN на 60 с; замер на проде — после применения миграции

<!-- api-contract: GET /api/public/availability -->
### GET `/api/public/availability`

Таблички главной, панель на странице салона, карточка карты. Публичный; limiter `publicRead` (300 / мин на адрес); `Cache-Control: public, s-maxage=60, stale-while-revalidate=120`. Клиенты: приложение React Query `staleTime: 60_000`, обновление при фокусе и pull-to-refresh; сайт — при открытии и смене дня/плитки, без опроса.

| Query | Обязателен | Значение |
| --- | --- | --- |
| `day` | да | `YYYY-MM-DD`, день бизнеса; от сегодня до сегодня + 13 по Asia/Bishkek, иначе 400 |
| `biz` | `biz` или `slug` | id бизнесов через запятую, 1–20 (главная, карта); порядок ответа — порядок `biz`, неодобренные и неизвестные пропускаются |
| `slug` | `biz` или `slug` | один салон (страница салона); неизвестный — 404 |
| `branch` | нет | один филиал этого бизнеса; неизвестный или неактивный — 404 |
| `specialty` | нет | `specialties.slug` (вкладка страницы салона, старая ссылка на главную); неизвестный — 400 `invalid_specialty` |
| `audience` | нет | `women` \| `men`; другое — 400 `invalid_audience` |
| `service` | нет, повторяется 1–20 | точные услуги (панель салона после выбора услуг); только вместе со `slug` и `branch`; главнее `specialty`; услуги не этого филиала — 400 |
| `staff` | нет | один мастер; только со `slug` |

```json
{"ok":true,"data":{"day":"2026-12-09","generatedAt":"2026-12-09T08:01:12.000Z","businesses":[{"bizId":"…","tz":"Asia/Bishkek","hasPromotion":true,"nearest":{"branchId":"…","day":"2026-12-09","startAt":"2026-12-09T08:00:00Z"},"branches":[{"branchId":"…","status":"ok","hours":[{"start":"09:00","end":"20:00"}],"window":{"start":"09:00","end":"20:00"},"cellMin":30,"mask":"0000000011011011001101","freeCount":12,"nearest":{"day":"2026-12-09","startAt":"2026-12-09T08:00:00Z"}}]}]}}
```

| Поле | Значение |
| --- | --- |
| `nearest` (филиал) | первое время `day`; если его нет — первое время следующих дней до `day + 13` (не дальше сегодня + 13); `null` — нет ничего за 14 дней. Один вызов SQL с `p_stop_at_first` |
| `nearest` (бизнес) | самое раннее `nearest` филиалов; его `branchId` — филиал, который показывает табличка главной |
| `hours` | интервалы `branch_working_hours` на день недели `day` (`extract(dow)`, 0 = воскресенье); `[]` — закрыто или часов нет |
| `window` | `hours`, расширенные до целых часов, не короче 4 ч; у круглосуточного филиала — 00:00–24:00; без часов — 09:00–21:00 |
| `mask` | по символу на ячейку 30 минут окна в день `day`: `1` — хотя бы одно время начала в `[начало ячейки, конец)`. `buildAvailabilityMask` из S2 |
| `freeCount` | число разных времён начала в `day` (столько же, сколько чисел покажет лента дней) |
| `closure` | только когда филиал [закрыт на этот день](../EXPLICIT_STAFF_SCHEDULES.md#закрыть-филиал-на-даты): `{ until, note }`, последний закрытый день и слова салона (`null`, если их нет); `hours` тогда `[]`. Не прочиталось — поля нет, остальной ответ прежний |
| `status` | `ok` или `unavailable` — расчёт этого филиала не удался или дольше 3 с: без `mask`/`nearest`/`freeCount`, остальной ответ возвращается (частичный ответ, не 500) |
| `hasPromotion` | у бизнеса есть акция, которую клиент может получить сегодня, хотя бы в одном активном филиале: активна, тип поддерживается (`free_after_n_visits`, `first_visit_discount`) с верными параметрами, `valid_from`/`valid_to` включают сегодняшний день **по часовому поясу бизнеса** (с 2026-12-10, R12) |
| `branches[].hasPromotion` | то же для одного филиала (с 2026-12-10, необязательное поле): значок акции на главной и карте ставится по филиалу |

Лимиты: на запрос с `biz` — до 5 филиалов на бизнес (первые по названию; страница салона спрашивает по филиалу), до 60 мастеров филиала, которые работают в этот день; до 8 параллельных вызовов SQL. Отзывы в ответ не входят: их берут из каталога (`review_avg` / `review_count` в `GET /api/mobile/home`, на сайте — запрос главной). Ошибки: `400 / validation` (день, цель, услуги, параметры), `400 / invalid_specialty`, `400 / invalid_audience`, `404 / not_found`, `503 / service_unavailable` (функция не развёрнута), `500 / internal` (чтение каталога), `429`. Тексты — `server.booking.availability*` в ru/ky/en.

<!-- api-contract: GET /api/public/availability/days -->
### GET `/api/public/availability/days`

Лента дней шага «Время» и листа переноса. Публичный; limiter `publicRead`; `Cache-Control: public, s-maxage=30, stale-while-revalidate=60`; тот же анонимный расчёт.

| Query | Обязателен | Значение |
| --- | --- | --- |
| `branch` | да | филиал; неизвестный или неактивный — 404 |
| `service` | да, повторяется 1–20 | услуги этого филиала, иначе 400 |
| `staff` | нет | один мастер; без него — «Любой мастер» |
| `from` | нет | `YYYY-MM-DD`, по умолчанию сегодня по Asia/Bishkek; от сегодня до сегодня + 60. Лента спрашивает по две недели: следующие — с датой `from` |
| `days` | нет | 1–14, по умолчанию 14 |

```json
{"ok":true,"data":{"branchId":"…","tz":"Asia/Bishkek","generatedAt":"…","days":[{"day":"2026-12-09","state":"open","count":12,"firstStartAt":"2026-12-09T03:00:00Z","window":{"start":"09:00","end":"20:00"}},{"day":"2026-12-10","state":"full","count":0,"firstStartAt":null,"window":{"start":"09:00","end":"20:00"}},{"day":"2026-12-13","state":"off","count":0,"firstStartAt":null,"window":null}]}}
```

`count` — разные времена начала в этот день = число кнопок времени шага «Время» (одна на время для «Любой мастер»). `state`: `open` (count > 0), `full` (кто-то работает в этом филиале, свободного нет), `off` (никто из подходящих мастеров не работает). `window` — как в `/availability` по часам филиала этого дня недели, `null` для `off`. У дня `off`, когда филиал закрыт на эту дату, есть ещё `closure: { until, note }`, как выше. Клиент подменяет `count` выбранного дня живым числом слотов, поэтому 30-секундный кеш не спорит с сеткой. Дни считаются до 4 параллельными вызовами SQL (`p_days` по 3–4 дня). Ошибки: `400 / validation`, `404 / not_found`, `503 / service_unavailable` (функция не развёрнута, ошибка или дольше 3 с), `500 / internal`, `429`.

<!-- api-contract: GET /api/public/salons/[slug]/hours -->
### GET `/api/public/salons/[slug]/hours`

Часы работы филиалов по дням недели и даты, когда они закрыты (25.12.2026): строки в «Филиалах» на странице салона в приложении. Страница на сайте читает то же самое сама, при сборке ответа сервером. Часы и закрытые даты сервер хранит минуту. Публичный; limiter `publicRead`; `Cache-Control: public, s-maxage=300, stale-while-revalidate=600`, а ответ без единого часа (так же выглядит и неудачное чтение) — `no-store`.

```json
{"ok":true,"data":{"tz":"Asia/Bishkek","branches":[{"branchId":"…","week":{"0":[],"1":[{"start":"09:00","end":"20:00"}]},"closures":[{"from":"2026-12-31","to":"2027-01-02","note":"Новый год"}]}]}}
```

| Поле | Значение |
| --- | --- |
| `tz` | часовой пояс салона. Сегодняшнего дня в ответе нет: ответ хранит CDN, день считает тот, кто показывает |
| `week` | день недели (0 = воскресенье) → интервалы `branch_working_hours` без перерывов филиала: 09:00–20:00 с перерывом 13:00–14:00 — это 09:00–13:00 и 14:00–20:00; `[]` — выходной; дня нет — часы на него не заданы. Пустой `week` — у филиала часов нет: страница о них молчит, а не пишет «выходной» |
| `closures` | [закрытия филиала на даты](../EXPLICIT_STAFF_SCHEDULES.md#закрыть-филиал-на-даты) с сегодняшнего дня: первый и последний закрытый день и слова салона (`null`, если их нет). Экран показывает те, что в ближайшие 14 дней |

Филиалы — активные, как на странице салона. Ошибки: 404 `not_found` — нет одобренного салона с таким адресом; 429. Строки «Пн–Пт 09:00–20:00» собирает общий код: [branchHours](../../packages/shared-client/src/branchHours.ts). Источники: [route](../../apps/web/src/app/api/public/salons/[slug]/hours/route.ts), [HTTP](../../apps/web/src/lib/publicAvailabilityHttp.ts), [чтение](../../apps/web/src/lib/publicBranchHours.ts).

<!-- api-contract: GET /api/public/specialties -->
### GET `/api/public/specialties`

Плитки «Что сделаем?» прежних сборок приложения: с 28.12.2026 на главной сайта и приложения вместо специальностей виды услуг, и код этот адрес не вызывает. Публичный, anon client; limiter `publicRead`; `Cache-Control: public, s-maxage=300, stale-while-revalidate=600`. Query `audience` = `women` \| `men` (другое — 400 `invalid_audience`). Успех: `{"ok":true,"data":[{"slug":"hair","salonCount":7}, …]}` — специальности, кроме `other`, у которых есть хотя бы один салон из `public_bookable_business_ids(_for)` с активной услугой этой специальности в активном филиале и действующей аудиторией (у салона `all` — аудитория услуги) `audience` или `all`; по `specialties.sort`. Названия плиток — из словарей клиентов, не из таблицы. Ошибки: `400 / invalid_audience`, `500 / internal`, `429`.

Тот же фильтр — параметр `specialty=<slug>` у `GET /api/mobile/businesses` и `?s=` или `?specialty=` у главной сайта ([page.tsx](../../apps/web/src/app/(home)/page.tsx)): только бизнесы с активной услугой этой специальности для выбранной стороны; фильтр `category` не меняется.

<!-- api-contract: POST /api/user/update-phone -->
### POST `/api/user/update-phone`

Источники: [route](../../apps/web/src/app/api/user/update-phone/route.ts) → [HTTP](../../apps/web/src/lib/userUpdatePhoneHttpService.ts) → [service](../../apps/web/src/lib/userUpdatePhoneService.ts).

Доступ: cookie-сессия; limiter **`auth`**, 5 / 15 минут на сессию, адресный backstop ×20 (`perSession`, пакет 3B). Тело JSON требует `phone: string`; строка обрезается и проверяется по `^\+[1-9]\d{7,14}$`.

```json
{"phone": "+996555123456"}
```

Эффект: серверный admin client вызывает `auth.admin.updateUserById` для текущего пользователя с `{ phone, phone_confirm: false }`. Этот маршрут **не подтверждает номер**, не отправляет OTP в собственной service-цепочке и не записывает `profiles.phone`. Прежний номер сначала освобождается из Auth-записи (`release_auth_phone`, API-10): Supabase Auth сохраняет `phone_confirmed_at` при смене номера через admin API, и без этого новый номер выглядел бы подтверждённым без кода (ARCH-01). Новый номер начинается неподтверждённым, его подтверждает следующий SMS-код. Тот же номер — успех без изменений.

Успех: `{"ok":true}`. Ошибки: `401 / auth`; отсутствующий/неверный телефон или ошибка Auth update — `400 / validation`; не удалось освободить прежний номер — `500 / internal`; `429`; невалидный JSON и прочие исключения проходят общий handler. Проверка реального процесса подтверждения номера и синхронизации Auth/profile остаётся отдельной runtime-задачей.

## Поиск места по сообщению на главной

«Подобрать место по этой фразе?» в поиске главной ([ASSISTANT §v6](../assistant/ASSISTANT.md#v6-поиск-места-своими-словами-на-главной)). Открыто гостям; только места с включённой чат-записью.

### GET `/api/public/assistant`

<!-- api-contract: GET /api/public/assistant -->

| Поле | Значение |
| --- | --- |
| Доступ | Публичный; limiter `publicRead`; ответ кэшируется на 60 с |
| Успех | 200 `{ ok: true, enabled }`: есть ли место, которое принимает онлайн-записи, с включённой чат-записью и оставшимися сообщениями месяца |
| Ошибки | Нет: выключенное развёртывание и ошибка чтения — `enabled: false` |

### POST `/api/public/assistant/find`

<!-- api-contract: POST /api/public/assistant/find -->

| Поле | Значение |
| --- | --- |
| Доступ | Публичный |
| Тело | До 8 КБ. `{ text }`: 1–500 символов, иначе 400 `validation` |
| Лимиты | На адрес: 5 в минуту и 40 в сутки → 429 `client_assistant_rate_limited`, `details.retryAfter`; на всех 200 в сутки → 503; limiter недоступен → 503 |
| Успех | 200 `{ ok: true, businesses: [{ slug, name, address }], previous }`: до 5 мест, лучшее первым; пусто — ничего не подошло. `previous` — ответ на «туда же, что в прошлый раз»: `found` — места из записей вошедшего клиента, последнее первым; `none` — записей там нет; `sign_in` — клиент не вошёл; null — об этом не просили. При `none` и `sign_in` показаны просто подходящие места |
| Ошибки | 503 `client_assistant_unavailable`: развёртывание выключено, мест нет, дневной потолок, ошибка или нечитаемый ответ модели |

### GET, POST `/api/public/assistant/voice`

<!-- api-contract: GET /api/public/assistant/voice -->
<!-- api-contract: POST /api/public/assistant/voice -->

Микрофон чатов записи ([ASSISTANT](../assistant/ASSISTANT.md#голосовые-сообщения)).

| Поле | Значение |
| --- | --- |
| Доступ | Публичный |
| GET | 200 `{ ok: true, enabled }`; кэшируется на 60 с |
| Тело POST | Сама запись, `Content-Type` `audio/webm`, `audio/ogg`, `audio/mp4`, `audio/m4a`, `audio/x-m4a`, `audio/aac` или `audio/mpeg`, до 2 МБ |
| Успех | 200 `{ ok: true, text }`. Ничего не отправляется и не хранится: текст отправляет сам человек |
| Лимиты | На адрес: 6 в минуту → 429 `client_assistant_rate_limited`, `details.retryAfter`; 30 в сутки на адрес и 500 на всех → 503 |
| Ошибки | 400 `validation` (другой тип, пустая запись); 413 `validation`; 422 `voice_not_heard`; 503 `voice_unavailable`: выключено, потолок или сбой распознавания |

## Запись в чате салона (ИИ-помощник v3)

«Записаться в чате» на странице салона ([ASSISTANT §v3](../assistant/ASSISTANT.md#v3-записаться-в-чате-для-клиентов)): ИИ отвечает клиенту об услугах, ценах, мастерах и свободном времени этого салона и готовит черновик записи; запись создаёт только сам клиент кнопкой «Записаться». Салон всегда берётся из `slug` на сервере, клиент — из сессии (cookie сайта или Bearer-токен приложения); модель не передаёт ни id бизнеса, ни id клиента. Чат работает при включённом развёртывании (`ASSISTANT_ENABLED` + `ANTHROPIC_API_KEY`), включённом переключателе салона (`businesses.client_assistant_enabled`) и оставшихся сообщениях тарифа.

### GET `/api/public/salons/[slug]/assistant`

<!-- api-contract: GET /api/public/salons/[slug]/assistant -->

| Поле | Значение |
| --- | --- |
| Доступ | Публичный; limiter `publicRead` |
| Успех | 200 `{ ok: true, enabled, viewer, guest_token, whatsapp_url, telegram_url, staff_chat }`: `staff_chat` — `{ enabled, open }` (можно ли позвать сотрудника и открыт ли уже разговор) или `null`; `guest_token` — случайный ключ (64 hex) для посетителя без аккаунта, null для вошедшего и когда гостям писать нельзя (тогда сначала вход); страница держит первый полученный ключ;: `enabled` — показывать ли вход в чат (переключатель включён, сообщения и бюджет месяца не исчерпаны, салон одобрен); `viewer` — ключ истории чата в браузере: 24 hex-символа односторонней свёртки id пользователя (не сам id) или `null` без сессии. Страница хранит историю по «viewer + slug» и стирает чужие; `whatsapp_url` — ссылка «Записаться через WhatsApp» `https://wa.me/<номер>?text=…#k-<код>` или `null`: только когда развёртывание «Записи через WhatsApp» готово, платформенный выключатель и переключатель салона включены, салон одобрен и у него есть сообщения месяца ([WHATSAPP_ASSISTANT](../assistant/WHATSAPP_ASSISTANT.md)); страница и приложение показывают кнопку и при `enabled: false`; `telegram_url` — ссылка «Записаться через Telegram» `https://t.me/<бот>?start=kb1_<код>_<ru\|ky\|en>` (язык запроса) или `null`, по тем же правилам со своими выключателями ([TELEGRAM_ASSISTANT](../assistant/TELEGRAM_ASSISTANT.md)); приложение поле пока не читает |
| Ошибки | Нет: неизвестный slug и выключенное развёртывание — `enabled: false`, `whatsapp_url: null`, `telegram_url: null`, страница выглядит как без чата. Не удалось прочитать — `enabled: null` и пустые ссылки: включён ли чат, неизвестно; страница сайта остаётся с тем, что пришло вместе с ней, приложение — с прошлым ответом, а без него карточку не показывает. `viewer` в таком ответе есть, если вошедшего успели узнать; `null` тогда не значит, что никто не вошёл, и переписку не стирают. `viewer: null` бывает и с `enabled: true` или `false`: служба входа не ответила, и сервер не узнал человека. Поэтому страница и приложение, которые знают, что он вошёл, по такому ответу тоже ничего не стирают и открытый разговор с сотрудником не закрывают. Выключенное развёртывание отвечает `{enabled: false, viewer: null}`, не читая сессию |

### POST `/api/public/salons/[slug]/assistant/chat`

<!-- api-contract: POST /api/public/salons/[slug]/assistant/chat -->

| Поле | Значение |
| --- | --- |
| Доступ | Вошедший клиент (cookie или Bearer) или гость с заголовком `X-Kezek-Chat-Guest` (ключ `guest_token`; сервер хранит только его SHA-256) → иначе 401 `auth`; салон по `slug` как на его странице (`readPublicBusinessPage`, анонимный клиент): нет — 404 `client_assistant_not_found`; не принимает записи — 503 `client_assistant_unavailable` |
| Тело | До 64 КБ (больше — 413 `payload_too_large` до разбора). `{ messages: [{ role: 'user' \| 'assistant', content }], locale?: 'ru' \| 'ky' \| 'en' }`: до 9 сообщений по 2000 символов (иначе 400); последнее — сообщение клиента, не длиннее 500 символов (иначе 400 `validation`, `details.max`); из истории берутся последние 8 сообщений по 1000 символов |
| Порядок | Шлюз развёртывания → сессия → лимитер клиента → тело → салон → резерв |
| Лимиты | На клиента во всех салонах: 5 сообщений в минуту и 20 за скользящие сутки; гость — 5 в минуту и 40 в сутки на адрес (Redis, до чтения салона) → 429 `client_assistant_rate_limited`, `details.retryAfter`; limiter недоступен → 503 |
| Квота | Гость — `client_assistant_reserve_guest_message`: сообщений гостя или доли гостей не осталось — 429 `client_assistant_guest_limit` (страница предлагает войти); остальное как у клиента. Клиент — `client_assistant_reserve_message` до вызова модели: выключено, нет сообщений тарифа или исчерпан бюджет (потрачено + сообщения в работе × $0,30) — одинаковый 503 `client_assistant_unavailable` («Чат временно недоступен, запишитесь обычным способом») без слов о тарифе; прошлое сообщение клиента ещё в работе (в любом салоне) или у салона 3 сообщения в работе — 429 `client_assistant_busy`; 30 сообщений клиента этому салону за месяц — 429 `client_assistant_month_limit`; после ответа — `client_assistant_settle_message` один раз |
| Модель | `CLIENT_ASSISTANT_MODEL` (по умолчанию `claude-haiku-5-5`), до 4 раундов инструментов, `max_tokens` 8192, effort `medium` |
| Успех | 200 `text/event-stream`: `delta {text}` (только текст итогового хода: текст хода, который вызывает инструменты, не показывается), `tool {name}`, `tool_result {name, ok, error?}` (диагностика: только код ошибки, страница его не показывает), `bookings {tz, items: [{id, start}]}` (свои будущие записи клиента, если ответ о них: страница показывает кнопки, открывающие запись), `slots {tz, starts[]}` (найденное свободное время: страница и приложение показывают до 6 кнопок, распределённых по всему найденному времени, под ответом, если черновика нет), `draft {draft_id, expires_at, summary}`, `done {}` (без счётчиков), `error {code, message}` (`client_assistant_failed`, `client_assistant_interrupted`, `client_assistant_unavailable`) |
| Данные | Только публичное (услуги, мастера, филиалы, часы, контакты страницы салона; свободное время — теми же функциями, что шаг «Время», от имени клиента; мастера, скрытые из онлайн-записи, не предлагаются) и свои будущие записи клиента в этом салоне (`client_id` = клиент, RLS) |

### POST `/api/public/salons/[slug]/assistant/drafts/[id]/confirm`

<!-- api-contract: POST /api/public/salons/[slug]/assistant/drafts/[id]/confirm -->

| Поле | Значение |
| --- | --- |
| Доступ | Только вошедший клиент. Черновик, подготовленный до входа, становится своим по ключу той же вкладки в `X-Kezek-Chat-Guest` (`client_assistant_adopt_guest_draft`, один раз); дальше — только свой и этого салона (`client_assistant_claim_booking_draft`), иначе 404 `client_assistant_draft_not_found`; салон выключил чат — 503 `client_assistant_unavailable` |
| Лимиты | 20 нажатий в минуту на клиента (общий с cancel) → 429 `rate_limit`; квоту сообщений не тратит |
| Тело | Необязательно: `{ "client_phone": "+996555123456" }` — номер, который клиент набрал на карточке после `client_phone_required`. Без него подтверждают, как раньше |
| Запись | Та же серверная команда, что `POST /api/quick-hold` вошедшего клиента (`createSignedInQuickHold` → `create_confirmed_booking`, актор — клиент, ключ идемпотентности = id черновика): горизонт 60 дней, лимиты, уведомления, `created_via = 'online'`, серверный `booking_success` воронки с заголовком `X-Funnel-Session` этого запроса. Второй вставки записи нет |
| Успех | 200 `{ ok: true, booking_id, already_confirmed, staff_name? }`; повтор — тот же `booking_id`. `staff_name` — мастер, к которому записали: если клиент мастера не называл, это может быть другой свободный, и карточка показывает его |
| Ошибки | 401; 404; 400 `client_phone_required` (у аккаунта нет номера: карточка спрашивает его и подтверждает тот же черновик) / `invalid_client_phone`; 409 `client_assistant_draft_busy` / `client_assistant_draft_cancelled` / `client_assistant_slot_taken` (время заняли — черновик снова можно изменить); 410 `client_assistant_draft_expired`; прочие отказы команды записи — её ответ как есть; 503 — команда точно откатилась (ошибка SQL) — черновик освобождён; исход неизвестен — черновик остаётся захваченным (повтор через 60 с — тот же идемпотентный запрос; после `expires_at` + 10 минут решает квитанция команды записи с хэшем `user:<клиент>`) |

### POST `/api/public/salons/[slug]/assistant/drafts/[id]/cancel`

<!-- api-contract: POST /api/public/salons/[slug]/assistant/drafts/[id]/cancel -->

| Поле | Значение |
| --- | --- |
| Доступ и лимиты | Как у confirm; тела нет |
| Успех | 200 `{ ok: true, status }`: `cancelled` или `expired` |
| Ошибки | 401; 404 `client_assistant_draft_not_found`; 409 `client_assistant_draft_confirmed` с `details.booking_id`, 409 `client_assistant_draft_busy`; 429; 503 |

Источники: [routes](../../apps/web/src/app/api/public/salons), [HTTP](../../apps/web/src/lib/assistant/clientAssistantHttpService.ts), [tools](../../apps/web/src/lib/assistant/clientAssistantTools.ts), [drafts](../../apps/web/src/lib/assistant/clientAssistantDraftService.ts), [SQL](../../supabase/migrations/20261231100000_client_assistant.sql), [изолированный тест](../../scripts/test-client-assistant-isolated.cjs).

### Разговор клиента с сотрудником

«Позвать сотрудника» ([ASSISTANT §v7](../assistant/ASSISTANT.md#v7-позвать-сотрудника)). Везде действует человек из сессии (cookie или Bearer); права проверяет SQL. Разговор — `{ id, status: 'open' | 'closed', messages: [{ id, author: 'client' | 'staff' | 'assistant', text, at, before_call }] }`; имя ответившего видит только команда. Лимиты на аккаунт: 60 чтений в минуту (счёт в памяти сервера: открытая страница спрашивает раз в 5–20 секунд) и 15 действий в минуту.

### GET `/api/public/salons/[slug]/assistant/staff`

<!-- api-contract: GET /api/public/salons/[slug]/assistant/staff -->

| Поле | Значение |
| --- | --- |
| Доступ | Вошедший клиент, свой разговор |
| Успех | 200 `{ ok, thread }`: открытый или завершённый за последние сутки, иначе `null`; чтение отмечает ответы увиденными |
| Ошибки | 401; 404; 429; 503 |

### POST `/api/public/salons/[slug]/assistant/staff`

<!-- api-contract: POST /api/public/salons/[slug]/assistant/staff -->

| Поле | Значение |
| --- | --- |
| Тело | `{ text, history? }` (strict): до 1000 символов; `history` — до 12 реплик разговора с ботом |
| Действие | Открывает разговор и ставит уведомление команде; уже открытый возвращается как есть |
| Ошибки | 400; 401; 404; 409 — владелец не включил; 429 — больше 3 вызовов за сутки; 503 |

### POST `/api/public/salons/[slug]/assistant/staff/messages`

<!-- api-contract: POST /api/public/salons/[slug]/assistant/staff/messages -->

| Поле | Значение |
| --- | --- |
| Тело | `{ text }` (strict), до 1000 символов |
| Успех | 200 `{ ok, thread }` |
| Ошибки | 400; 401; 404; 409 — разговор завершён; 429 — слишком часто или 200 сообщений; 503 |

### POST `/api/public/salons/[slug]/assistant/staff/close`

<!-- api-contract: POST /api/public/salons/[slug]/assistant/staff/close -->

| Поле | Значение |
| --- | --- |
| Действие | Клиент возвращается к боту: открытый разговор завершается |
| Ошибки | 401; 404; 429; 503 |

### GET `/api/client-chats`

<!-- api-contract: GET /api/client-chats -->

| Поле | Значение |
| --- | --- |
| Доступ | `?biz=<uuid>`: владелец, роль `admin` или администратор работающего филиала этого бизнеса; иначе 403 |
| Успех | 200 `{ ok, enabled, waiting, threads }`: `waiting` — сколько клиентов ждут ответа |
| Ошибки | 400; 401; 403; 429; 503 |

### GET `/api/client-chats/[id]`

<!-- api-contract: GET /api/client-chats/[id] -->

| Поле | Значение |
| --- | --- |
| Доступ | Как у списка; чужой разговор — 404 |
| Успех | 200 `{ ok, thread }` с именами ответивших и `client_name` |
| Ошибки | 401; 404; 429; 503 |

### POST `/api/client-chats/[id]/messages`

<!-- api-contract: POST /api/client-chats/[id]/messages -->

| Поле | Значение |
| --- | --- |
| Тело | `{ text }` (strict), до 1000 символов |
| Действие | Ответ виден клиенту в чате; если он его не увидел, через минуту уходит уведомление |
| Ошибки | 400; 401; 404; 409 — разговор завершён; 429; 503 |

### POST `/api/client-chats/[id]/close`

<!-- api-contract: POST /api/client-chats/[id]/close -->

| Поле | Значение |
| --- | --- |
| Действие | Сотрудник завершает разговор |
| Ошибки | 401; 404; 429; 503 |

## Границы этого справочника

Поля и побочные эффекты выше описывают наблюдаемый исходный код, включая его неоднородность. Документ не исправляет атомарность операций, полноту валидации, обработку ошибок, политику удаления истории или правдивость `confirmed` в guest flow. Изменение этих контрактов требует отдельной продуктовой задачи и проверки; текущий статус и уже зарегистрированные риски находятся в [PROJECT_STATUS](../PROJECT_STATUS.md) и [ENGINEERING_FINDINGS](../ENGINEERING_FINDINGS.md).

Новые endpoints, не входившие в пять исходных разделов, перечислены в [общем каталоге API](../../API_DOCUMENTATION.md); наличие ссылки на route там не означает, что для него выполнена runtime-приёмка. При изменении перечисленных routes следует обновлять этот справочник вместе с соответствующим source-контрактом.

# API: аутентификация, администрирование и интеграции

Статус: справочник текущих исходников. Статическая сверка: **2026-11-01**. Runtime с реальными внешними сервисами: **NOT_RUN**. Владелец: maintainers API. Аудитория: разработчики web/mobile и эксплуатация. Предпосылка для использования: отдельное разрешение на выбранную среду и операцию; описание маршрута не разрешает отправлять сообщения, менять сессии, рейтинги или финансовые данные.

Документ покрывает прежние разделы «Аутентификация», «Администрирование», «Cron Jobs», «Webhooks», «Уведомления» и «WhatsApp», включая добавленный 2026-11-10 worker очереди уведомлений. Методы и контракты сверены по `route.ts`, HTTP adapters, services и применяемым схемам. Полный каталог других маршрутов — [API_DOCUMENTATION.md](../../API_DOCUMENTATION.md). Правила изменений — [CONTRIBUTING.md](../../CONTRIBUTING.md); открытые дефекты и границы выводов — [ENGINEERING_FINDINGS.md](../ENGINEERING_FINDINGS.md). Наличие кода не подтверждает настройки deployed environment или успешное исполнение.

## Общие соглашения

Для перечисленных JSON-ответов `200 S(data)` ниже означает `{"ok":true,"data":...}`; `E(status, error)` означает JSON `{"ok":false,"error":"...","message":"..."}` с указанным HTTP status и необязательным `details`. Это сокращения описания, а не JSON-примеры. Исключения с полями в корне и текстовым ответом указаны явно. Форматы определяет [apiErrorHandler.ts](../../apps/web/src/lib/apiErrorHandler.ts), подробнее — [API_ERROR_FORMATS.md](../../apps/web/src/lib/API_ERROR_FORMATS.md).

В таблицах ошибок перечислены явные ветки соответствующего endpoint. Неожиданные исключения проходят через `withErrorHandler`: статус зависит в том числе от текста `Error.message`, fallback — 500. Поэтому необработанный `req.json()` не гарантирует 400 на любой поврежденный JSON. Переданные `details` helper не удаляет в production.

`Cookie session` ниже означает `supabase.auth.getUser()` через серверный клиент cookies. Сам по себе `Authorization: Bearer <user JWT>` не является подтвержденным контрактом этих HTTP adapters. [Middleware](../../apps/web/src/middleware.ts) пропускает `/api`; общей проверки роли или подписи для всех API в нем нет. Контроли внешнего gateway/WAF по исходникам неизвестны.

Лимиты относятся к [withRateLimit](../../apps/web/src/lib/rateLimit.ts):

| Обозначение | Настройка в route | Практическая граница |
| --- | --- | --- |
| `auth/route` | 5 запросов за 15 минут, отдельный prefix данного пути | IP, а не пользователь; общий NAT делит лимит |
| `normal/route` | 30 запросов за 60 секунд | Отдельный method + routeId budget; IP scope делится за NAT |
| `critical/route` | 5 запросов за 60 секунд | Отдельный method + routeId budget; IP scope делится за NAT |
| `none` | Нет `withRateLimit` на route | Не обещает отсутствие или наличие внешнего ограничения |

У ограниченных routes 429 имеет `error: "rate_limit_exceeded"`, `message`, корневой `retryAfter`, заголовки `Retry-After` и `X-RateLimit-*`. С 2026-11-10 production missing/error Redis или неподтверждённая trusted-ingress policy дают503 `service_unavailable` до handler; process fallback в production отсутствует. Детали — [RATE_LIMITING.md](../../RATE_LIMITING.md). Ни лимиты, ни это описание не являются измерением пропускной способности.

## Аутентификация

<!-- api-contract: POST /api/auth/telegram/login -->
### POST `/api/auth/telegram/login`

Цепочка: [route](../../apps/web/src/app/api/auth/telegram/login/route.ts) → [HTTP](../../apps/web/src/lib/telegramLoginHttpService.ts) → [route service](../../apps/web/src/lib/telegramLoginRouteService.ts) → [login service](../../apps/web/src/lib/telegramLoginService.ts).

- **Auth:** существующая session не требуется. Проверяется подпись Telegram Login Widget с `TELEGRAM_BOT_TOKEN`; [verifyTelegramAuthOnce](../../apps/web/src/lib/telegram/verify.ts) принимает `auth_date` не старше 10 минут (плюс 60 с расхождения часов) и не позже чем через 60 с в будущем, сравнивает HMAC за постоянное время и принимает один подписанный payload один раз (hash занимается в общем хранилище лимитера на 15 минут, отдельно для `login` и `link`; недоступное хранилище — отказ). Это не вход через строку Mini App `initData`.
- **Input:** JSON полей `TelegramAuthData`: обязательны `id`, `hash`, `auth_date`; опциональны `first_name`, `last_name`, `username`, `photo_url`. HTTP делает TypeScript cast; service проверяет truthiness трех обязательных полей, формат hash (64 hex), свежесть и подпись, но не применяет `telegramAuthDataSchema`.
- **Success:** `200 S(data)` с `userId`, `email`, `password`, `needsSignIn: true`, `redirect: "/"`; текущий lower service также возвращает `linkage` (`existing` или `created`), сохраняемый adapter. Точный источник — `TelegramLoginResult` и возврат `handleTelegramLogin`. Ответ содержит учетные данные для следующего client sign-in; session/cookie этот endpoint не создает.
- **Errors:** 400 `validation`, `details.code` = `missing_data` / `invalid_signature`; 401 `auth` / `auth_expired` (устаревшие или будущие данные); 409 `conflict` / `auth_replayed` (payload уже использован); 503 `service_unavailable` / `service_key_missing`, `not_configured` (нет bot token) или `unavailable` (общее хранилище не ответило); 500 `internal` с `auth_error` / `session_error` при создании auth user или подготовке password.
- **Limiter:** `auth/route` с override **20 / 15 минут** на адрес (CGNAT; подбор исключён подписью и однократностью, пакет 3B), prefix `api/auth/telegram/login`.
- **Side effects / ограничения:** находит профиль по Telegram ID либо создает auth user и profile; обновляет Telegram-поля и сбрасывает password для входа. Некоторые ошибки записи profile/metadata только логируются, поэтому 200 не подтверждает успешность каждой сопутствующей записи. Ответ нельзя сохранять в логи или примеры с реальными credentials.

<!-- api-contract: POST /api/auth/telegram/link -->
### POST `/api/auth/telegram/link`

Цепочка: [route](../../apps/web/src/app/api/auth/telegram/link/route.ts) → [HTTP](../../apps/web/src/lib/telegramLinkHttpService.ts) → [service](../../apps/web/src/lib/telegramLinkService.ts).

- **Auth:** cookie session, затем та же проверка Telegram Widget signature, свежести и однократности (purpose `link`).
- **Input:** строгая [telegramAuthDataSchema](../../apps/web/src/lib/validation/schemas.ts): положительные целые `id` и `auth_date`, непустой `hash`, необязательные строки имени/username и URL `photo_url`; лишние поля отклоняются. В отличие от login, здесь действительно вызывается `validateRequest`.
- **Success:** `200 S({message: "Telegram успешно привязан"})`.
- **Errors:** 401 `auth`; 400 `validation` для JSON/schema/signature; 401 `auth_expired`, 409 `auth_replayed`, 503 `not_configured` / `unavailable` — как у login; занятый другим профилем Telegram ID дает **400 `conflict`**, `details.code: "already_linked"`; 500 `internal` / `update_error` при записи profile.
- **Limiter:** `auth/route` 5 / 15 минут на сессию, адресный backstop ×20 (`perSession`, пакет 3B), prefix `api/auth/telegram/link`.
- **Side effects / ограничения:** обновляет `profiles.telegram_*`, `telegram_verified`, затем auth user metadata. Ошибка последнего шага логируется и не отменяет 200; общей транзакции этих записей нет.

<!-- api-contract: POST /api/auth/sign-out -->
### POST `/api/auth/sign-out`

Цепочка: [route](../../apps/web/src/app/api/auth/sign-out/route.ts) → [HTTP](../../apps/web/src/lib/authSignOutHttpService.ts) → [service](../../apps/web/src/lib/authSignOutService.ts).

Изменено **2026-12-31** (B-121): сервер действительно заканчивает сеанс. Как устроен весь выход — [как человек выходит](../SIGN_IN.md#как-человек-выходит).

- **Auth / input:** читает текущую cookie session; отсутствие пользователя не является ошибкой. Тело и query не используются.
- **Success:** 200, поля находятся в корне:

```json
{"ok":true,"message":"Выход выполнен"}
```

- **Errors / limiter:** только общий exception handler; `none`.
- **Side effects / ограничения:** заканчивает в Supabase Auth все сеансы аккаунта (`admin.auth.admin.signOut(access_token)`; истёкший сначала продлевается). 401, 403 и 404 значат, что браузер успел раньше; другая ошибка оставляет предупреждение `AuthSignOut` в журнале, ответ всё равно 200. Удаляет cookies `sb-<projectRef>-auth-token` и `sb-<projectRef>-auth-token-code-verifier`, `kezek_staff_id` и всё, что браузер помнит о человеке, вместе с копиями `*_kept`; язык остаётся. Части длинной cookie (`.0`, `.1`) стирает сама страница.

<!-- api-contract: POST /api/auth/renew -->
### POST `/api/auth/renew`

Добавлено **2026-12-31** (W-007, B-118). Цепочка: [route](../../apps/web/src/app/api/auth/renew/route.ts) → [HTTP](../../apps/web/src/lib/sessionRenewalHttpService.ts) → [renewSession](../../apps/web/src/lib/sessionRenewal.ts). Зачем это нужно — [как вход продлевается](../SIGN_IN.md#как-вход-продлевается).

- **Auth / input:** cookies сессии браузера; тело и query не используются. Запрос шлют первые слова страницы, начатой из памяти, и открытая вкладка, когда она сама получила или продлила сессию.
- **Success:** 204 без тела, `Cache-Control: no-store`. Истёкшая сессия продлена, новые cookies в ответе; действующая записана ещё раз как есть, на 400 дней. Без сессии cookies не меняются.
- **Errors / limiter:** ясный отказ Supabase Auth («такой сессии нет») — тоже 204, cookies `sb-…` стёрты. Занятый или молчащий Auth — 204 без изменений и предупреждение `SessionRenewal` в журнале. Limiter `none`.
- **Side effects / ограничения:** не больше одного обмена refresh token. Токенов в теле ответа нет. С чужого сайта запрос бесполезен: cookies `SameSite=Lax` с ним не приходят.

<!-- api-contract: POST /api/keep-cookies -->
### POST `/api/keep-cookies`

Добавлено **2026-12-31** (B-118). Цепочка: [route](../../apps/web/src/app/api/keep-cookies/route.ts) → [HTTP](../../apps/web/src/lib/keepCookiesHttpService.ts) → [keptCookies](../../apps/web/src/lib/keptCookies.ts). Safari на iPhone через неделю стирает cookies, которые записала страница; то, что пришло ответом сервера, живёт свой срок.

- **Auth / input:** вход не нужен. Читаются cookies `kezek_lang`, `kezek_audience`, `kezek_guest_visit`, `kezek_viewer`, `kezek_visit_ahead`; тело и query не используются. Страница спрашивает только тогда, когда что-то из этого изменила.
- **Success:** 204 без тела, `Cache-Control: no-store`. Рядом с каждой из этих cookies встаёт копия `<имя>_kept` на тот же срок (HttpOnly, SameSite=Lax, Secure на HTTPS). Такая же копия не переписывается, а копия cookie, которой больше нет, стирается.
- **Errors / limiter:** только общий exception handler; `none`.
- **Side effects / ограничения:** в базу ничего не пишется. Другие cookies, прежде всего сессия, не копируются. Возвращает потерянное middleware, до первого слова страницы.

<!-- api-contract: POST /api/auth/mobile-exchange -->
<!-- api-contract: GET /api/auth/mobile-exchange -->
### POST и GET `/api/auth/mobile-exchange` — bound one-use grant

Контракт обновлён **2026-11-10** по локальному исправлению ENG-01/ENG-08. Цепочка: [route](../../apps/web/src/app/api/auth/mobile-exchange/route.ts) → [HTTP](../../apps/web/src/lib/mobileExchangeHttpService.ts) → [grant service](../../apps/web/src/lib/mobileExchangeService.ts) → [migration/RPC](../../supabase/migrations/20261109090000_bound_mobile_session_grants.sql) → [verified identity session issuer](../../apps/web/src/lib/verifiedIdentitySession.ts).

| Method / input | Проверка и limiter | Ответ |
| --- | --- | --- |
| POST JSON `code`, `codeVerifier` | Code: 43 base64url символа, verifier: 43–128 символов RFC7636; лишние поля и token ingress отклоняются. `auth/route` с override 20 / 15 минут на адрес (одноразовый код с PKCE; CGNAT, пакет 3B), отдельный prefix | `200 S({accessToken,refreshToken})`; 400 validation для формата, 400 invalid_grant для чужого verifier/неизвестного/просроченного/повторного grant; 503 service_unavailable при storage/Auth failure |
| GET, любые query | Discovery и обмен отключены; нет обращения к grant storage | 410 gone, без pending/code/session данных |

После подтверждения identity только серверный caller создаёт случайный 32-byte grant. БД хранит SHA256 кода, SHA256 verifier инициатора, user ID и TTL **2 минуты**; access/refresh tokens в storage отсутствуют. Challenge берётся из сохранённой Telegram/WhatsApp attempt, а не из подтверждающего запроса. RPC атомарно отмечает grant consumed только при совпадении обоих hashes и непросроченном TTL; конкурентный повтор не получает user ID. Issuance удаляет до 500 истёкших grant за вызов. Публичные DB roles не имеют доступа к таблице/RPC.

После consume issuer проверяет user ID, локально получает magic-link token через Auth admin generateLink и обменивает его через verifyOtp; оба ответа сверяются с целевым user ID. Пароль не сбрасывается, письмо не отправляется. Для phone-only пользователя назначается внутренний UUID-email в `auth.kezek.invalid`. Если Auth недоступен после consume, grant остаётся использованным: нужен новый вход. Все ответы этого HTTP adapter имеют `Cache-Control: no-store` и `Referrer-Policy: no-referrer`.

[Native client](../../apps/mobile/src/navigation/useRootNavigationSession.ts) передаёт verifier через POST; глобальный pending recovery удалён. [Legacy callback page](../../apps/web/src/app/auth/callback-mobile/page.tsx) больше не принимает и не пересылает tokens. Google использует Supabase PKCE и точный `kezek://auth/callback?code=...`; ссылки с raw tokens или exchange_code отклоняются. Новый mobile client и миграция должны выпускаться согласованно; старые attempts без challenge fail closed.

**Проверено локально:** unit/integration mocks и отдельный PostgreSQL без сети, 12 конкурентных consume → один победитель. [Воспроизводимая SQL проверка](../../scripts/test-mobile-auth-grants-isolated.cjs). **NOT_RUN:** применение на удалённой БД, provider end-to-end, реальные mobile builds и rollout. Это исправление не закрывает весь auth: legacy Telegram Widget по-прежнему использует password-reset путь, описанный выше.

<!-- api-contract: POST /api/auth/web-handoff -->
<!-- api-contract: GET /auth/handoff -->
### POST `/api/auth/web-handoff` и GET `/auth/handoff` — вход в веб-кабинет из приложения

Добавлено **2026-11-17**. Цепочка: [API route](../../apps/web/src/app/api/auth/web-handoff/route.ts) и [page route](../../apps/web/src/app/auth/handoff/route.ts) → [HTTP](../../apps/web/src/lib/webHandoffHttpService.ts) → [коды и хранилище](../../apps/web/src/lib/webHandoff.ts) → [выпуск сессии](../../apps/web/src/lib/verifiedIdentitySession.ts).

| Method / input | Проверка и limiter | Ответ |
| --- | --- | --- |
| POST JSON `{next?}` (строгая схема, `next` ≤512) | Сессия вызывающего: bearer (приложение) или cookie; limiter `normal` | `200 {ok:true,url}` — `<NEXT_PUBLIC_SITE_ORIGIN>/auth/handoff?code=…`; 401 без сессии; 400 схема; 503 без общего хранилища |
| GET `?code=` (43 символа base64url) | limiter `normal`; код одноразовый | 307 сразу на `next` или в кабинет человека, cookies новой сессии в том же ответе (с 2026-12-31); иначе 307 на `/auth/sign-in?error=handoff_expired|handoff_unavailable|handoff_failed` |

Код — 32 случайных байта; в Upstash Redis хранится только SHA-256 кода с user ID и санитизированным `next` (`SET NX EX 60`), погашение атомарное (`GETDEL`). В production без Redis функция недоступна (503 / handoff_unavailable), без per-instance fallback. Сессия браузера выпускается заново (generateLink + verifyOtp) и не делит refresh token с приложением: раньше приложение открывало `/auth/callback#access_token=…&refresh_token=…` со своей сессией, и ротация refresh token в Supabase разлогинивала обе стороны. Все ответы: `Cache-Control: no-store`, `Referrer-Policy: no-referrer`.

**Проверено локально:** unit-тесты кода/хранилища и HTTP-цепочки, повторное погашение отклоняется. **NOT_RUN:** реальный Redis и мобильная сборка с новым клиентом.

## Администрирование

<!-- api-contract: GET /api/admin/health-check -->
### GET `/api/admin/health-check`

Цепочка: [route](../../apps/web/src/app/api/admin/health-check/route.ts) → [HTTP](../../apps/web/src/lib/adminHealthCheckHttpService.ts) → [caller access](../../apps/web/src/lib/adminHealthCheckReadService.ts) → [HealthCheckResult](../../apps/web/src/lib/adminHealthCheckService.ts) / [queue health](../../apps/web/src/lib/backgroundQueueHealth.ts).

- **Auth:** подтверждённая cookie session + [checkCurrentUserIsSuperAdmin](../../apps/web/src/lib/adminAccess.ts): strict boolean от `is_super_admin()` через тот же session client, identity в SQL — `auth.uid()`. Input отсутствует.
- **Success:** `200 S(HealthCheckResult)`: внутренний `data.ok`, ISO `timestamp`, `alerts[]`, `services` (`core`, `supabase`, `email`, `whatsapp`, `redis`) и `checks` (`shifts`, `ratings`, `promotions`, `cronExecutions`, `backgroundQueues`, `database`: `ok`, `sizeMb`, `limitMb`, `percent`, `largest[]`). Внешнее `ok:true` означает завершение handler, не отсутствие проблем: читайте `data.ok` и `alerts`.
- **Errors:** 401 `auth`, 403 `forbidden`, 503 `service_unavailable` при ошибке проверки роли; остальные — общий handler. **Limiter:** `read`.
- **Side effects / ограничения:** читает DB, сообщений не отправляет. Ошибка источника/count/cron journal/queue health даёт 500; число смен и промо берётся из точного HEAD count. Свежесть ratings — последний успешный запуск `recalculate-ratings` в `cron_executions` (не старше 2 дней; Ratings v2: тихие дни не пишут строк метрик), последние `metric_date` уровней показываются только для справки. Cron учитывает пропущенные/неуспешные/зависшие запуски и выключенные worker. Это не liveness probe всех providers: `supabase.status` означает успешные DB reads, а email/WhatsApp/Redis остаются `degraded` с пояснением отдельной проверки. Подробнее — [MONITORING_AND_ALERTS.md](../../MONITORING_AND_ALERTS.md).

<!-- api-contract: GET /api/admin/performance/stats -->
### GET `/api/admin/performance/stats`

Цепочка: [route](../../apps/web/src/app/api/admin/performance/stats/route.ts) → [HTTP](../../apps/web/src/lib/performanceStatsHttpService.ts) → [PerformanceStatsResult](../../apps/web/src/lib/performanceStatsService.ts) → [shared Redis collector](../../apps/web/src/lib/performanceStore.ts).

- **Auth / input:** cookie session + текущий global super_admin; тело/query не используются. Auth error не разрешает stale user.
- **Success:** 200 S({stats,timestamp,windowStart,windowEnd,status,storage,percentilesApproximate}). status=observed либо no_data; storage=shared-redis. Окно — пять завершённых Redis TIME минут, задержка до минуты. Элемент: source(client/server), operation, unit(ms/score), count, unknownCount, avgDuration/minDuration/maxDuration, approximate p95Duration/p99Duration и errorRate0..1. CLS имеет безразмерную единицу score.
- **Errors:** 401 auth, 403 forbidden,503 service_unavailable при ошибке role read или общего store. **Limiter:** `read`.
- **Граница:** фиксированные instrumented RPC/browser series, без process-memory fallback. Пустой доступный store — no_data, не healthy. Клиентские samples недоверенные и не смешиваются с server series. Метаданные и идентификаторы не хранятся; ограничения и outcome classifier — [PERFORMANCE_MONITORING](../../PERFORMANCE_MONITORING.md).

<!-- api-contract: POST /api/admin/initialize-ratings -->
### POST `/api/admin/initialize-ratings`

Цепочка: [route](../../apps/web/src/app/api/admin/initialize-ratings/route.ts) → [HTTP](../../apps/web/src/lib/initializeRatingsHttpService.ts) → [role check](../../apps/web/src/lib/initializeRatingsRouteService.ts) → [InitializeRatingsPayload / service](../../apps/web/src/lib/initializeRatingsService.ts).

- **Auth:** подтверждённая cookie session, затем общий [adminAccess](../../apps/web/src/lib/adminAccess.ts) вызывает `is_super_admin()` через тот же caller client. Принимается только boolean true без ошибки, actor-параметр отсутствует. Канонический predicate использует `auth.uid()` и [три поддерживаемых global role stores](../../supabase/migrations/20261110132000_privileged_maintenance_acl.sql).
- **Input:** JSON с optional `days_back`, `start_date`, `end_date`, `finalize_only`; Zod нет. Invalid JSON заменяется `{}`. `finalize_only === true` имеет приоритет и вызывает `update_all_aggregated_ratings`. Если обе даты соответствуют форме `YYYY-MM-DD`, используется `recalculate_ratings_for_date_range`: start не больше end, диапазон не более 31 дня. Проверяется regex формы, не полноценная календарная валидность. Иначе `days_back` преобразуется через `Number` и `floor`, default 30, допустимо 1..365; вызывается `initialize_all_ratings`.
- **Success:** `200 S({message})` после awaited RPC. Это не 202/job ID и не сообщение о поставленной в очередь задаче. Date-range режим сообщает о необходимости отдельного `finalize_only: true` для агрегированных рейтингов.
- **Errors:** 401 `auth`, 403 `forbidden`; 400 `validation` для диапазонов, 503 `service_unavailable` при ошибке проверки роли; 500 `internal` для RPC error. TypeScript cast статуса в route service не меняет фактический 500.
- **Limiter:** `critical/route`. **Side effects / ограничения:** пересчитывает метрики/рейтинги в DB в рамках запроса; separate background job, checkpoint и request timeout в этой цепочке не предусмотрены. Сами функции пересчёта с 19 ноября 2026 исполняет только `service_role` ([ENG-122](../../supabase/migrations/20261119110000_rating_functions_service_only.sql)): ограничение диапазона в 31 день действует только в этом маршруте, а прямой вызов через REST API с ключом `anon` или сессией пользователя отклоняется.

<!-- api-contract: GET /api/admin/promotions/debug -->
### GET `/api/admin/promotions/debug`

Цепочка: [route](../../apps/web/src/app/api/admin/promotions/debug/route.ts) → [HTTP](../../apps/web/src/lib/promotionsDebugHttpService.ts) → [access/input](../../apps/web/src/lib/promotionsDebugRouteService.ts) → [PromotionsDebugResult](../../apps/web/src/lib/promotionsDebugService.ts).

- **Auth:** cookie session и общий [adminAccess](../../apps/web/src/lib/adminAccess.ts): `is_super_admin()` тем же session client, принимается только boolean true без ошибки.
- **Input:** query `clientId`, `branchId`, `bizId`; минимум одно непустое значение, каждое заданное должно соответствовать UUID regex (versions 1..5). Можно передать несколько; взаимная принадлежность объектов не проверяется этим debug route.
- **Success:** `200 S(PromotionsDebugResult)`: optional `client`, `branch`, `biz`; массивы `promotionUsage`, `referrals`, `bookings`, `activePromotions`, `anomalies`. Это диагностические данные, а не агрегат `{usage_stats}`. С 10.12.2026 (пакет исправлений акций, R13) email и телефон клиента и участников реферальных связей отдаются только последними 4 символами (`•••3456`); полный контакт route не возвращает.
- **Errors:** 401 `auth`, 403 `forbidden`, 503 `service_unavailable` при ошибке проверки роли, 400 `validation`; Ошибка любого чтения БД — 500 с общим сообщением (текст БД только в логе/Sentry), а не пустая секция. **Limiter:** `normal/route`.
- **Side effects / ограничения:** только чтение с service client. Для клиента limit 100 usages, 50 referrals, 50 bookings; отсутствие entity (`maybeSingle`) даёт успешный результат без этой секции. Anomaly `duplicate_usage` держит целые UUID записи и акции. Branch promotions не имеют явного limit и фильтра `is_active=true`, несмотря на имя `activePromotions`. Anomalies рассчитаны по выбранному/усеченному набору, это не полный аудит данных.

## Cron Jobs

Для трех маршрутов ниже текущий метод — **GET**; тело, date query и `X-Cron-Secret` не используются. Auth — точное сравнение заголовка `Authorization` с `Bearer <secret>`, где secret берется из `CRON_SECRET || VERCEL_CRON_SECRET`; cookie/роль пользователя не проверяются. Несовпадение дает `E(401, auth)`. С 2026-11-10 [общий guard](../../apps/web/src/lib/cronAuthorization.ts) отклоняет отсутствующий, пустой, пробельный или окружённый пробелами secret до создания клиента БД и вызова service. Сравнение bearer выполняется через timingSafeEqual. [Изолированные tests](../../apps/web/src/__tests__/lib/cronAuthorization.test.ts) проверяют denial-before-dependency; deployment-конфигурация здесь не проверялась. Limiter у всех трех — `none`.

Оба manifest генерируются из одного [cronJobs.json](../../apps/web/src/config/cronJobs.json); расписания и правила эксплуатации находятся в [CRON_SETUP.md](../../CRON_SETUP.md) и [OPERATIONS.md](../OPERATIONS.md). После auth каждый включённый cron записывает начало и результат через [tracking](../../apps/web/src/lib/cronExecutionTracking.ts). Запись начала при сбое повторяется один раз с тем же id; не подтвердившаяся и после повтора даёт 503 до работы (строка закрывается как `tracking_start_unconfirmed`); неподтверждённая запись результата даёт 503 без повторного выполнения. Журнал не подтверждает полноту вложенных бизнесовых результатов. Регистрация задач в конкретном deployment ещё не проверена. Bishkek — UTC+6.

<!-- api-contract: GET /api/cron/close-shifts -->
### GET `/api/cron/close-shifts`

Цепочка: [route](../../apps/web/src/app/api/cron/close-shifts/route.ts) → [HTTP](../../apps/web/src/lib/closeShiftsCronHttpService.ts) → [CloseShiftsCronResult](../../apps/web/src/lib/closeShiftsCronService.ts).

Расписание: pg_cron `kezek_close_shifts` каждые 5 минут, но сайт зовётся только когда `private.overdue_shift_work_due()` видит смену, которую закрыл бы `claim_overdue_staff_shifts`, или открытую смену бизнеса с неверным часовым поясом ([20261231470000](../../supabase/migrations/20261231470000_cron_close_shifts_digest_only_with_work.sql)); список часовых поясов сервера для этого больше не читается ([20261231570000](../../supabase/migrations/20261231570000_cheaper_shift_and_reminder_crons.sql)); запасной ежедневный запуск Vercel остаётся.

- **Input/auth/limiter:** общие cron правила выше; просроченность определяется по календарю каждого бизнеса, включая весь накопленный хвост.
- **Success:** `200 S({ok:true,message,closed,total,attempted,pending,hasMore,errors})`. Партия до 25 смен, lease пять минут, бюджет обработки 45 секунд; каждый RPC ограничен 10 с (`CLOSE_SHIFTS_RPC_MAX_MS`), service client — транспортным дедлайном 12 с (`CLOSE_SHIFTS_REQUEST_TIMEOUT_MS`, страховка выше 10 с; запрос, упёршийся в дедлайн, даёт 500 и запись запуска `failed`, а не зависший `running`). Успех при `hasMore:true` означает завершение партии, а не всей очереди.
- **Errors:** 500 `internal` при ошибке claim или любой обработанной смены; частичный summary возвращается в `details`. Ошибка не превращается в `ok:true`; неисправная старая смена не блокирует все последующие попытки благодаря порядку claim.
- **Side effects / ограничения:** финансовая мутация через GET. [Claim/snapshot](../../supabase/migrations/20261110113000_shift_close_backlog.sql) использует `SKIP LOCKED`, читает полный ledger и revision; атомарный Close сверяет revision/настройки, сохраняет финансы и статусы. Полночь берётся после даты самой смены в timezone бизнеса. Пустой ledger при paid/confirmed bookings требует review. Незавершённые lease восстанавливаются последующим запуском; предел нагрузки deployment ещё не измерен.

<!-- api-contract: GET /api/cron/recalculate-ratings -->
### GET `/api/cron/recalculate-ratings`

Цепочка: [route](../../apps/web/src/app/api/cron/recalculate-ratings/route.ts) → [HTTP](../../apps/web/src/lib/recalculateRatingsCronHttpService.ts) → [runRecalculateRatingsCron](../../apps/web/src/lib/recalculateRatingsCronService.ts).

- **Input/auth/limiter:** общие cron правила. Service сам определяет вчерашний день и range по последней `biz_day_metrics.metric_date`, с максимальным lookback 7 дней.
- **Success:** `200 S(data)` с `message`, `rangeStart`, `rangeEnd`, `processedDays`, `durationMs`, `reviewRatingsChanged` (сколько строк мастеров, филиалов и бизнесов изменил пересчёт рейтинга по отзывам; `null`, если он не удался — тогда уходит письмо об ошибке); optional `metricsSummary`, `errorsSummary`, `ratingNullSummary` (доля пустого индекса только сообщается: с Ratings v2 `NULL` — нормальное «пока нет данных», письмо по ней не отправляется). Полные вложенные поля определены типами `MetricsSummary`, `ErrorsSummary`, `RatingNullSummary` и возвратом функции в source. Это не `updated_count`.
- **Errors:** 500 `internal` при ошибке recalculation RPC; service также пытается отправить alert email. Ошибки отправки alert логируются и не заменяют исходный результат.
- **Side effects / ограничения:** вызывает `recalculate_ratings_for_date` (для одного дня передает `p_date:null`) либо `recalculate_ratings_for_date_range`, затем `recompute_review_ratings()` ([публичный рейтинг по отзывам](../../supabase/migrations/20261210090000_public_review_rating.sql): отзывы старше 365 дней выпадают); читает summary и может отправлять письма. Даже при `errorsSummary.total > 0` после успешного RPC ответ остается 200; смотрите вложенные diagnostics. Проверка свежести по одной таблице и ограниченный lookback не гарантируют восстановление всех пропусков. Запуск ожидает RPC и provider в текущем запросе.

<!-- api-contract: GET /api/cron/health-check-alerts -->
### GET `/api/cron/health-check-alerts`

Цепочка: [route](../../apps/web/src/app/api/cron/health-check-alerts/route.ts) → [HTTP](../../apps/web/src/lib/healthCheckAlertsCronHttpService.ts) → [runHealthCheckAlerts return type](../../apps/web/src/lib/healthCheckAlertsCronService.ts).

- **Input/auth/limiter:** общие cron правила.
- **Success:** `200 S({healthCheck,alertSent})`. `healthCheck` содержит `ok`, `alerts[]`, `checks` с разделами `shifts`, `ratings`, `promotions`, `telegramMobileAuth`, `googleMobileAuth`, `cronExecutions`, `backgroundQueues`, `database`. `alertSent` сообщает о принятии отправки провайдером, не о доставке в inbox. Вложенный `healthCheck.ok` может быть false при успешной доставке alert.
- **Errors:** 500 `internal` при ошибке чтения источника либо неуспехе отправки. Для неуспешной отправки `details` содержит `healthCheck` и `emailError`; частичные чтения не выдаются за здоровую картину. Auth — 401, tracking — 503, как выше.
- **Side effects / ограничения:** DB reads и возможное alert email. Сначала — [расход на ИИ](../OPERATIONS.md#расход-на-ии): когда он перешёл очередной порог, супер-админы получают письмо и Telegram; сбой этой части виден в Sentry и ответа маршрута не меняет. Telegram/Google сравнивают текущие и предыдущие 24 часа: рост failures минимум на 5 и в 1,5 раза; падение rate ниже 0,6 с ухудшением минимум на 0,15. Нулевые события не доказывают здоровье auth. Счётчики используют точный HEAD count; свежесть рейтингов — последний успешный запуск `recalculate-ratings` в `cron_executions` (`checks.ratings`: `ok`, `lastSuccessAt`, `daysSinceLastRun`), а не последние строки метрик. Проверка cron различает failed/stuck/overdue/unobserved и disabled. `overdue` — последний успех старше `maxDelaySeconds` из [cronJobs.json](../../apps/web/src/config/cronJobs.json). Это самый долгий промежуток между запусками, которые будут наверняка: `close-shifts`, `whatsapp-inbox`, `whatsapp-assistant` и `weekly-digest` база зовёт только при работе, в тихий день у них один ежедневный запуск, поэтому 27 часов; `booking-notifications` база зовёт не реже раза в час, поэтому 2 часа, и по нему видно, что база перестала звать сайт. Queue health отдельно проверяет due/age, failed и ambiguous; успешный запуск worker не означает отсутствие очереди. Повторный вызов может повторно отправить alert: durable deduplication этих писем нет; внешний монитор полного отказа deployment требуется отдельно.

<!-- api-contract: GET /api/cron/billing-daily -->
### GET `/api/cron/billing-daily`

Цепочка: [route](../../apps/web/src/app/api/cron/billing-daily/route.ts) → [cron service](../../apps/web/src/lib/billing/billingCronService.ts) → SQL `billing_daily_tick` ([миграция](../../supabase/migrations/20261203090000_billing_tariffs.sql)) и [сообщения владельцу](../../apps/web/src/lib/billing/billingNotifications.ts). Раз в день (02:00 UTC), тарифы v1 ([правила](../billing/TARIFFS.md)).

- **Input/auth/limiter:** общие cron правила (Bearer `CRON_SECRET`, учёт запуска `billing-daily`).
- **Success:** `200 S(data)`: `launched`; `whatsapp_used_up` — у скольких одобренных бизнесов сообщения WhatsApp этого месяца кончились; `notifications: {queued, sent, failed}`; после запуска тарифов ещё `now`, `trials_ended`, `past_due`, `moved_to_free`, `downgrades_applied`, `renewal_invoices`, `renewal_failures`.
- **Errors:** 401; 500 `internal`, если сам проход не выполнился (подробность — только в логе); 503 при недоступном учёте запусков.
- **Side effects / ограничения:** до запуска тарифов и после него: у кого сообщения WhatsApp месяца кончились, тому ставится напоминание `whatsapp_used_up`, одно на месяц и лимит ([whatsAppUsedUp](../../apps/web/src/lib/billing/whatsAppUsedUp.ts)); месяц прошёл, а отправить не удалось — оно закрывается без отправки. Это идёт после напоминаний о тарифах: спросить нужно о каждом месте, и они этого не ждут. Остальное только после запуска: закончившиеся пробные периоды → `free`; закончившиеся оплаченные периоды → `past_due` с грейс-периодом (отменённое продление — сразу `free`, отложенное понижение становится тарифом); закончившийся грейс → `free`; за `renewal_notice_days` (7) до конца периода — счёт на продление (если у бизнеса нет другого открытого счёта; сбой, например без реквизитов Kelchi, пишется в `billing_events` и повторяется завтра). Напоминания (`trial_ending` за 3 дня, `trial_ended`, `renewal_due` на 7/3/1 день, `past_due`, `grace_ending` за день, `moved_to_free`) ставятся в `billing_notifications` один раз на (бизнес, вид, период) и отправляются владельцу в Telegram, на подтверждённые e-mail и уведомлением в приложение; неотправленные повторяются следующими запусками до 5 попыток в течение 14 дней. Не больше 200 сообщений за запуск.

<!-- api-contract: GET /api/cron/staff-rankings -->
### GET `/api/cron/staff-rankings`

Цепочка: [route](../../apps/web/src/app/api/cron/staff-rankings/route.ts) → [HTTP](../../apps/web/src/lib/rankings/rankingsHttpService.ts) → [runStaffRankingsCron](../../apps/web/src/lib/rankings/rankingComputeService.ts) → SQL `compute_staff_rankings` ([миграция](../../supabase/migrations/20261210090300_staff_rankings.sql)). Каждую ночь в 21:00 UTC (03:00 Asia/Bishkek), правила — [RATINGS_V2](../RATINGS_V2.md) §3.

- **Input/auth/limiter:** общие cron правила (Bearer `CRON_SECRET`, учёт запуска `staff-rankings`).
- **Success:** `200 S(data)`: `month` и `year` — `{status: computed|frozen|not_started, period_kind, period_start, groups, published, rows}` (`not_started` — период раньше `ranking_config.starts_from`, 2026-12-01: не считается) последнего закончившегося месяца и года по календарю Бишкека; `notified: {month, year}` — `{rows, pushed, failed}`.
- **Errors:** 401; 500 `internal`, если подсчёт или чтение не удались (подробность — в логе); 503 при недоступном учёте запусков.
- **Side effects / ограничения:** период считается один раз и замораживается: все запуски после 1-го числа (1 января для года) отвечают `frozen` и ничего не меняют. После подсчёта новые места топ-10 атомарно помечаются (`notified_at`, update ... returning), и только захваченным мастерам уходит push (Expo, на языке `preferred_locale`; токен `DeviceNotRegistered` удаляется): параллельный запуск не пришлёт его дважды; без push место видно в кабинете мастера. Ошибка push только логируется и не повторяется.

<!-- api-contract: GET /api/cron/weekly-digest -->
### GET `/api/cron/weekly-digest`

Цепочка: [route](../../apps/web/src/app/api/cron/weekly-digest/route.ts) → [HTTP](../../apps/web/src/lib/weeklyDigest/weeklyDigestHttpService.ts) → [runWeeklyDigest](../../apps/web/src/lib/weeklyDigest/weeklyDigestService.ts) ([WEEKLY_DIGEST](../digest/WEEKLY_DIGEST.md)).

- **Input/auth/limiter:** общие cron правила (Bearer `CRON_SECRET`, учёт запуска `weekly-digest`). Каждый час в :05 из pg_cron (`kezek_weekly_digest`, [20261231120000](../../supabase/migrations/20261231120000_weekly_digest.sql)), с [20261231470000](../../supabase/migrations/20261231470000_cron_close_shifts_digest_only_with_work.sql) — только с понедельника по среду по Бишкеку, запасной ежедневный запуск Vercel в 02:15 UTC (08:15 в Бишкеке по понедельникам). `maxDuration` 300 с.
- **Success:** `200 S({claimed, built, skipped, buildFailed, advice: {written, refused, failed}, delivered, deliverySkipped, retried, deliveryFailed, errors: 0, hasMore})`; без функций в базе (миграция не применена) — `{…, unavailable: true, enabled: false}` без работы.
- **Errors:** 401; 500 `internal` при ошибке claim или завершения доставки (частичный итог в `details`); 503 при недоступном учёте запусков.
- **Side effects / ограничения:** `weekly_digest_claim` создаёт строку (бизнес, неделя) для одобренных бизнесов с владельцем, у которых по местному времени от понедельника 08:00 до конца вторника (пропущенный час и одобрение во вторник догоняются; неделя — прошлый понедельник); уникальность (бизнес, неделя) — повторный запуск ничего не собирает дважды. Неудачная сборка ждёт `next_attempt_at` = 5 мин × 2^(n−1) (до 12 ч), после 5 попыток `failed`. Сборка — те же `business_reports`, `assistant_lapsed_clients`, `assistant_upcoming_load`, что у «Отчётов» и «Помощника», без частей, закрытых тарифом; совет ИИ — только при `ASSISTANT_ENABLED` и под общим месячным потолком `billing_settings.weekly_digest_monthly_cost_cap_micro_usd`, оплачивается один раз (текст сохраняется при закрытии резерва и берётся повторной сборкой); сбой модели письмо не задерживает. Доставка — письмо (Resend, `Idempotency-Key: weekly-digest/<id>/<sha256(email)>`, 409/429/5xx — повтор; `List-Unsubscribe` на `POST /api/weekly-digest/unsubscribe/<token>`) при «Итоги недели на почту» и push владельцу при «Итоги недели в приложении» (временный отказ всех токенов — повтор; после потери аренды push может прийти дважды); повтор с backoff 5 мин × 2^(n−1), до 8 попыток, истёкшая аренда 8-й попытки — `failed`; доставленный канал не повторяется. Бюджет 200 с, волны по 4.

<!-- api-contract: GET /api/cron/booking-notifications -->
### GET `/api/cron/booking-notifications`

Цепочка: [route](../../apps/web/src/app/api/cron/booking-notifications/route.ts) → [worker](../../apps/web/src/lib/notifications/outboxWorker.ts) → [store](../../apps/web/src/lib/notifications/outboxStore.ts) / [planner](../../apps/web/src/lib/notifications/BookingNotificationPlanner.ts) / [transport](../../apps/web/src/lib/notifications/outboxTransport.ts).

Расписание: pg_cron `kezek_booking_notifications` каждые 2 минуты, но сайт зовётся только когда `private.notification_work_due()` видит работу (готовая строка любой из пяти очередей или `desk_log.tell_at`), и раз в час в :00 без проверки ([20261231460000](../../supabase/migrations/20261231460000_notification_cron_only_with_work.sql), [20261231570000](../../supabase/migrations/20261231570000_cheaper_shift_and_reminder_crons.sql)). Напоминания о визите и повторные просьбы об отзыве ставит в очередь сама база: pg_cron `kezek_booking_reminders` каждые 10 минут, без сайта. Часовой вызов нужен тому, что зависит от настроек сайта: напоминания вернуться и о закупках, воскресная сводка выходных, очистка. Напоминание о визите может прийти до 12 минут позже срока; каждый вызов сайта — платное время Vercel (около 0,5 с: сервер успевает заснуть).

- **Auth/input:** точный bearer для непустого `CRON_SECRET || VERCEL_CRON_SECRET`, через общий fail-closed guard; body/query не используются. Ошибка — `{ "ok": false, "error": "unauthorized" }`, HTTP 401. Пользовательская cookie/роль не заменяет cron secret. Limiter — `none`; claim ограничен двумя событиями.
- **Shift-close letters (20261217090000):** на каждом запуске, до проверки флага, [shift outbox](../../apps/web/src/lib/notifications/shiftNotificationOutbox.ts) досылает письма о закрытии смены из `shift_notification_outbox` (до 20 строк, lease 90 секунд); каждый ответ несёт `shiftNotifications: {claimed,sent,retried,failed,errors}`, а `errors > 0` даёт `ok:false` и HTTP 503. Без применённой миграции шаг ничего не делает.
- **Reception letters (20261231320000):** при заданном `DESK_PIN_SECRET` [ownerNotice](../../apps/web/src/lib/reception/ownerNotice.ts) на каждом запуске досылает владельцам письма о планшете ресепшена из `desk_log` (до 20); ответ несёт `deskNotices: {claimed,sent,errors}`, `errors > 0` даёт `ok:false` и HTTP 503. Без миграции шаг ничего не делает.
- **Day-off and schedule notices:** при `DAY_OFF_PICKS_ENABLED` сначала ставятся воскресные сводки выходных, затем [day-off outbox](../../apps/web/src/lib/notifications/dayOffNotificationOutbox.ts) досылает `day_off_notification_outbox`; без него досылаются только уведомления графика шага 9 ([20261231360000](../../supabase/migrations/20261231360000_staff_time_off_requests.sql): просьбы о выходном, «Ваш график изменён»), без сводок. Ответ несёт `dayOffNotifications`; `errors > 0` даёт `ok:false` и HTTP 503.
- **Activation:** до `BOOKING_NOTIFICATION_WORKER_ENABLED=true` ответ `{ "ok": true, "enabled": false, "shiftNotifications": {…} }` без событий брони. Расписание и развёрнутая активация здесь не подтверждены.
- **Success:** top-level `{ok:true,enabled:true,claimed,outcomes,errors,pruned,reminders,reviewReminders}` с `errors: 0`; `reminders` и `reviewReminders` — сколько напоминаний о визите и напоминаний об отзыве поставлено в очередь в этом запуске. Если хотя бы одно событие завершилось `worker_incomplete` из-за неожиданной ошибки, тот же body с `ok:false` и `errors > 0`, HTTP 503; cron tracking записывает запуск как неуспешный, причина каждого события — в логе с id события (R25-13). `outcomes` перечисляет исходы `sent`, `retry`, `continue`, `failed`, `obsolete` либо `lease_lost`. Ошибка запуска/БД — `{ "ok": false, "error": "outbox_worker_failed" }`, HTTP 503. Успешный cron HTTP не означает успех каждой доставки: проверяйте исходы и dead letters.
- **Effects:** волны по два события через SKIP LOCKED/lease 90 секунд, максимум 100 событий за запуск; уже обработанные IDs исключаются до конца запуска. Immutable payload и receipts по получателю; рабочий бюджет 45 секунд, provider deadline 8 секунд, DB HTTP deadline 5 секунд. Новые волны требуют запаса на отправку и подтверждения. Восемь ошибочных попыток переводят событие в failed; продолжение из-за бюджета не расходует попытку ошибки. Перед отправкой проверяется актуальная ревизия брони; событие о брони, чьё начало уже наступило, закрывается `obsolete`/`booking_in_past` без отправки (R25-15); исключение — просьба и напоминание об отзыве (`review_request`, `review_reminder`, [REVIEW_REQUESTS](../REVIEW_REQUESTS.md)): для них worker сначала вызывает `defer_review_request_quiet_hours` (в тихие часы 22:00–09:00 по времени бизнеса событие возвращается в очередь до 10:00 без траты попытки, исход `continue`), затем спрашивает `review_request_skip_reason` и закрывает событие `obsolete` с этой причиной, а при отсутствии канала — `obsolete`/`no_channel`; после закрытия события ссылка в его payload заменяется на `[redacted]`. Пустой `EMAIL_FROM` — email-доставки не планируются. Health считает `failed`/`ambiguous` за последние 24 часа (R25-14). Скалярные JSON RPC не зависят от REST row cap; service-only health возвращает backlog без PII. Очистка удаляет персональные payload/receipts после 30 дней, сохраняя маркер события от повторного enqueue.
- **Guarantee boundary:** Resend использует стабильный ключ в пределах консервативного окна 23 часа; неопределённые Telegram/WhatsApp не повторяются автоматически и требуют ручной сверки. Подробности и официальная документация — [notification guide](../../apps/web/src/lib/notifications/README.md). Локальные [unit tests](../../apps/web/src/__tests__/api/cron/booking-notifications.test.ts) и [изолированный PostgreSQL runner](../../scripts/test-booking-notification-outbox-isolated.cjs) выполнены; live provider/runtime delivery — NOT_RUN.

## Webhooks

<!-- api-contract: GET /api/webhooks/whatsapp -->
### GET `/api/webhooks/whatsapp`

Цепочка: [route](../../apps/web/src/app/api/webhooks/whatsapp/route.ts) → [HTTP](../../apps/web/src/lib/whatsAppWebhookHttpService.ts).

- **Auth / input:** query `hub.mode=subscribe`, `hub.verify_token`, `hub.challenge`; token сравнивается с `getWhatsAppVerifyToken()` из [env helpers](../../apps/web/src/lib/env.ts). Cookie session не требуется.
- **Success:** HTTP 200 с непустым `hub.challenge` как raw response body, **без JSON envelope**.
- **Errors:** 403 `forbidden` при несовпадении mode/token; ошибка отсутствующей configuration — общий handler.
- **Limiter / side effects:** `none`; проверка subscription handshake без DB mutations.

<!-- api-contract: POST /api/webhooks/whatsapp -->
### POST `/api/webhooks/whatsapp` — подписанный входящий запрос

Цепочка: [route](../../apps/web/src/app/api/webhooks/whatsapp/route.ts) → [HTTP](../../apps/web/src/lib/whatsAppWebhookHttpService.ts) → [receive service](../../apps/web/src/lib/whatsAppWebhookService.ts) → [parser](../../apps/web/src/lib/whatsappInbox/parse.ts) / [store](../../apps/web/src/lib/whatsappInbox/store.ts) → [SQL inbox](../../supabase/migrations/20261110124000_whatsapp_inbox.sql).

- **Auth:** `X-Hub-Signature-256: sha256=<hex>` проверяется HMAC-SHA256 по исходным bytes до JSON parsing и любых side effects. [Verifier](../../apps/web/src/lib/whatsAppWebhookSignature.ts) использует timing-safe comparison и серверный `WHATSAPP_APP_SECRET` (Meta app secret). GET verify token не заменяет подпись POST. Session не требуется. Соответствует [контракту Meta SDK](https://whatsapp.github.io/WhatsApp-Nodejs-SDK/api-reference/webhooks/start/).
- **Input:** не более 512 KiB и 2 секунд чтения. JSON `object: "whatsapp_business_account"`, `entry[].changes[].value`; каждый value содержит `metadata.phone_number_id`, совпадающий с настроенным `WHATSAPP_PHONE_NUMBER_ID`. Всего до 100 messages: ID 1–512 символов, sender 7–15 цифр, timestamp — Unix seconds, type — ограниченная строка, text body до 4096 символов. Parser проверяет эти поля; лишние provider fields не сохраняются. Status-only callback не исполняет команд и не разрешает повтор неопределённой отправки.
- **Success:** HTTP 200 с корневыми полями:

```json
{"ok":true,"success":true}
```

- **Errors / limiter:** без app secret / receiver config — 503; неверная подпись — 403; невалидные bytes/JSON/schema/receiver — 400; один ID с другим hash или исходным timestamp — 409; ошибка/неопределённый commit DB — 503, позволяющий provider повторить доставку. Limiter: none; parser и batch ограничены. Фактическая provider retry policy не проверена локальными tests.
- **Side effects / ack:** только атомарное сохранение всего message batch либо подтверждение уже сохранённых идентичных IDs. HTTP 200 означает приём, **не исполнение команды или доставку ответа**. Worker может быть выключен; сообщения всё равно сохраняются. Ключ `(receiver, message_id)`, hash нормализованных командных входов включает исходный подписанный timestamp. Legacy ID из `whatsapp_messages` получает `legacy_manual`, даже при `processed=false`; автоматического replay старой истории нет. Сообщение старше 24 часов принимается как `expired`, без исполнения.
- **«Запись через WhatsApp»** ([WHATSAPP_ASSISTANT](../assistant/WHATSAPP_ASSISTANT.md)): при готовом развёртывании (`WHATSAPP_ASSISTANT_ENABLED` и настройки WhatsApp) и включённом платформенном выключателе `whatsapp_assistant_receive` первым смотрит сообщения и берёт только текст с действующим кодом салона `#k-xxxxxx`, а свободный текст, START, свои кнопки (`wa1:…`) и голые «да» / «ок» / «отмена» / «cancel» без номера записи — только в живом разговоре (номер привязан к салону, не STOP, последнее сообщение меньше 24 ч назад, или его сообщение с кодом ещё в очереди меньше 5 минут). Команды с номером («подтвердить 1», «отмена 2»), «напомни» / «мои записи», «помощь», медиа и чужие кнопки не берутся никогда; всё не взятое сохраняется в inbox команд как раньше. Невалидные элементы пропускаются, пакет не отклоняется (никогда не 400 из-за ассистента). Тело ответа то же. Если ассистент что-то взял, после ответа запускается его воркер (`after()`). Нет миграции (`PGRST202`/`42883`/`42P01`) — ассистент ничего не берёт, одна запись в Sentry, всё уходит в inbox. Другая ошибка сохранения у ассистента — 503, Meta повторит доставку, повтор идемпотентен по `message_id`.

Проверки границы: [HTTP tests](../../apps/web/src/__tests__/api/webhooks/whatsapp.test.ts), [parser/worker tests](../../apps/web/src/__tests__/lib/whatsappInbox.test.ts), [isolated SQL runner](../../scripts/test-whatsapp-inbox-isolated.cjs). Synthetic данные, без вызова provider. Deployment, Meta callback и delivery остаются отдельными воротами.

<!-- api-contract: GET /api/cron/whatsapp-assistant -->
### GET `/api/cron/whatsapp-assistant`

Цепочка: [route](../../apps/web/src/app/api/cron/whatsapp-assistant/route.ts) → [service](../../apps/web/src/lib/whatsappAssistant/service.ts) → [worker](../../apps/web/src/lib/whatsappAssistant/worker.ts) / [handler](../../apps/web/src/lib/whatsappAssistant/handler.ts) / [SQL](../../supabase/migrations/20261231130000_whatsapp_assistant.sql) ([WHATSAPP_ASSISTANT](../assistant/WHATSAPP_ASSISTANT.md)).

- **Input/auth/limiter:** общие cron правила (Bearer `CRON_SECRET`, учёт запуска `whatsapp-assistant`). Каждые 2 минуты из pg_cron (`kezek_whatsapp_assistant`), но только когда в `whatsapp_assistant_inbox` есть строка `pending`/`processing` ([20261231450000](../../supabase/migrations/20261231450000_cron_calls_only_with_work.sql): каждый вызов — платное время Vercel), запасной ежедневный запуск Vercel; основной запуск — из вебхука после ответа Meta или Telegram. `maxDuration` 300 с. Один запуск обслуживает два канала, WhatsApp и [Telegram](../assistant/TELEGRAM_ASSISTANT.md): каждый работает, только если готово его развёртывание (`WHATSAPP_ASSISTANT_ENABLED`, `TELEGRAM_ASSISTANT_ENABLED`), параллельно и независимо. Не готов ни один — `200 {ok: true, enabled: false}` без учёта запуска и без работы.
- **Success:** `200 {ok: true, enabled: true, claimed, replied, ignored, deferred, failed, errors, telegram?}`: счётчики WhatsApp на верхнем уровне, такие же счётчики Telegram — в `telegram` (нет поля — канал не работал); есть `errors` в любом канале (сломались воркер или база) — 503 с тем же телом (лог в Sentry без номеров и текстов); `failed` (ответ провайдера по отдельному сообщению, оно закрыто) — обычный 200.
- **Errors:** 401; 503 `assistant_worker_failed` при ошибке воркера любого канала (второй при этом доработал); 503 при недоступном учёте запусков. Нет миграции ассистента (`PGRST202`/`42883`/`42P01`) — не ошибка: `200 {ok: true, enabled: false}`, одна запись в Sentry на экземпляр.
- **Side effects / ограничения:** до 4 сообщений за запуск, бюджет 240 с, аренда 280 с; одно сообщение номера за раз; ответы сохраняются до первой отправки и шлются только внутри 24-часового окна; повтор после возможной отправки — только при ответе провайдера «ничего не отправлено», иначе `ambiguous`. Вызовы модели тратят общую квоту чат-записи салона.

<!-- api-contract: GET /api/cron/whatsapp-inbox -->
### GET `/api/cron/whatsapp-inbox`

Цепочка: [route](../../apps/web/src/app/api/cron/whatsapp-inbox/route.ts) → [worker](../../apps/web/src/lib/whatsappInbox/worker.ts) → [store](../../apps/web/src/lib/whatsappInbox/store.ts) / [SQL](../../supabase/migrations/20261110124000_whatsapp_inbox.sql) / [transport](../../apps/web/src/lib/notifications/outboxTransport.ts).

- **Auth / activation:** общий fail-closed cron bearer guard до privileged client. pg_cron зовёт его каждые 2 минуты только при строке `pending`/`processing` в `whatsapp_inbox` и раз в сутки без проверки (`kezek_whatsapp_inbox_daily`, 03:17 по Бишкеку, ради очистки 30-дневных записей; [20261231450000](../../supabase/migrations/20261231450000_cron_calls_only_with_work.sql)). Без точного `WHATSAPP_INBOX_WORKER_ENABLED=true` возвращает `{"ok":true,"enabled":false}` без worker/tracking. Расписание — [cron source](../../apps/web/src/config/cronJobs.json); activation требует отдельного rollout после миграций и receiver config.
- **Input / output:** body/query нет. Включённый запуск возвращает корневые `ok,enabled,claimed,sent,failed,deferred,errors`. Ошибка зависимости/receipt или новая терминальная ошибка отправки — HTTP 503; неверная авторизация — 401. Выполнение worker не доказывает доставку адресату.
- **Boundaries:** до 20 messages, волны до 4; новые волны только в первые 20 секунд, резерв на command/begin/send/receipt в бюджете 45 секунд. DB HTTP deadline 5 секунд, provider — 8 секунд; SQL lease 90 секунд, максимум 8 attempts с backoff. `SKIP LOCKED` и token fencing разделяют workers. Команда старше 24 часов не исполняется.
- **Commands / ownership:** точные RU/EN команды; «да»/«ок» внутри обычного текста не являются командами. Неверный номер записи запрашивает выбор. SQL находит аккаунт, который подтвердил номер sender: `profiles.whatsapp_phone` с `whatsapp_verified` или `auth.users.phone` с `phone_confirmed_at` ([20261231810000](../../supabase/migrations/20261231810000_whatsapp_commands_by_confirmed_number.sql)); телефон, вписанный в профиль, не выбирает никого, два таких аккаунта — `identity_ambiguous`. Записи без аккаунта (`client_id IS NULL`) принадлежат своему номеру, даже если у номера есть аккаунт. Receiver, принадлежность и статус повторно проверяются в транзакции после блокировки staff → booking. [Защищённые confirm/cancel wrappers](../../supabase/migrations/20261110123000_service_only_booking_commands.sql) обязательны; paid/финансово связанные отмены требуют отдельной сверки.
- **Atomicity / replies:** booking transition, его outbox event и неизменяемый command/reply receipt — одна транзакция. До внешнего send сохраняется `reply_started_at`. Неизвестный WhatsApp outcome, потерянный receipt после принятия или истёкший started lease → `ambiguous`, без автоматической повторной отправки. Только известный 429 или отсутствие provider config до отправки разрешают retry. Ответ на команду и booking notification — разные сообщения.
- **Recovery / retention:** `failed`, `ambiguous`, `legacy_manual`, `expired` требуют просмотра command/provider outcome оператором. Возврат в pending без сверки недопустим. После 30 дней PII доступно bounded cleanup; receiver/message ID/hash/timestamp остаются tombstone. Ежедневный retention вызывает pruning независимо от enabled flag worker. Подробности — [WhatsApp setup](../../WHATSAPP_SETUP.md).

## Уведомления

<!-- api-contract: POST /api/notify -->
### POST `/api/notify`

Контракт обновлён 2026-11-10. Цепочка: [route](../../apps/web/src/app/api/notify/route.ts) → [HTTP](../../apps/web/src/lib/notifyHttpService.ts) → [runNotifyBooking](../../apps/web/src/lib/notifyBookingService.ts) → [SQL enqueue](../../supabase/migrations/20261110090000_booking_notification_outbox.sql).

- **Auth:** проверенная cookie или bearer identity. Пользователь должен совпадать с `booking.client_id` либо пройти manager business context и принадлежность booking бизнесу. Cookie manager identity должна совпадать с проверенным пользователем запроса; чужая cookie не разрешает действие bearer-пользователю. Manager context по-прежнему требует доступный cookie context.
- **Input:** строгая [notifyRequestSchema](../../apps/web/src/lib/validation/schemas.ts): `type` — `hold`, `confirm`, `cancel`; `booking_id` — UUID. Лишние поля отклоняются.
- **Success:** `200 S({queued:true,event_id})`. Событие зарегистрировано долговечно; это не счётчик отправок и не обещание доставки. Повтор для той же booking revision/type возвращает тот же event ID.
- **Errors:** 400 `validation`; 401 `auth`; 403 `forbidden`; 404 `not_found`; 409 `notification_state_mismatch`, если текущий статус не соответствует типу; 503 `service_unavailable` при отказе enqueue. Email credentials для HTTP enqueue не требуются.
- **Limiter:** `normal/shared`.
- **Side effects / ограничения:** HTTP не вызывает провайдеров и не меняет статус брони. Booking trigger уже записывает событие транзакционно; этот endpoint разрешает только проверенный повтор enqueue. Получатели, partial receipts, retry/deadletter и пределы внешней дедупликации — [notification guide](../../apps/web/src/lib/notifications/README.md). [Локальные contract tests](../../apps/web/src/__tests__/api/notify.test.ts) проверяют авторизацию и enqueue без реальных сообщений.

## WhatsApp: подтверждение телефона профиля

Следующие два пути **не выполняют standalone login** и не возвращают Supabase session. Они работают с уже авторизованным пользователем. Другие `/api/auth/whatsapp/*` routes — отдельный контракт в полном [API-каталоге](../../API_DOCUMENTATION.md).

<!-- api-contract: POST /api/whatsapp/send-otp -->
### POST `/api/whatsapp/send-otp`

Цепочка: [route](../../apps/web/src/app/api/whatsapp/send-otp/route.ts) → [HTTP](../../apps/web/src/lib/whatsAppSendOtpHttpService.ts) → [route service](../../apps/web/src/lib/whatsAppSendOtpRouteService.ts) → [WhatsAppSendOtpResult](../../apps/web/src/lib/whatsAppSendOtpService.ts).

- **Auth / input:** Bearer мобильного приложения (B5, 26 ноября 2026) или cookie session. Optional JSON `phone` (строка); иначе берется `profiles.whatsapp_phone`. Malformed JSON в HTTP превращается в отсутствие `phone`, а не обязательный 400. Номер нормализуется через [normalizePhoneToE164](../../apps/web/src/lib/senders/sms.ts) (правдоподобный E.164, +996 — 9 цифр); уже подтвержденный тот же номер отклоняется. Коды уходят только на номера разрешённых стран ([whatsAppOtpLimits](../../apps/web/src/lib/whatsAppOtpLimits.ts): +996).
- **Success:** `200 S({message: "Код отправлен на WhatsApp"})`. Язык сообщения с кодом — `X-Kezek-Locale`, иначе cookie `kezek_lang`, если задан перевод шаблона; иначе язык по умолчанию.
- **Errors:** 401 `auth`; 400 `validation` с `details.code`: `profile_error`, `no_phone`, `invalid_phone`, `country_not_supported`, `already_verified`; 429 `rate_limit` с `details.code` `account_rate_limit` (3 / 15 мин на аккаунт), `account_daily_limit` (10 / 24 ч на аккаунт), `address_daily_limit` (20 / 24 ч на адрес), `phone_rate_limit`, `phone_daily_limit`, `phone_blocked`, `global_daily_cap` (50 / 24 ч на всех) и `Retry-After`; 503 `service_unavailable` — limiter недоступен; 503 `internal` / `otp_secret_not_configured`, `otp_template_not_configured`; 500 `internal` / `otp_save_failed` либо `send_failed`.
- **Limiter:** `auth/route` 5 / 15 минут на сессию, адресный backstop ×20 (`perSession`, пакет 3B), prefix `api/whatsapp/send-otp`; лимиты аккаунта, номера, адреса и сервиса в общем limiter списываются атомарно перед сохранением и отправкой кода (security package 1, [RATE_LIMITING](../../RATE_LIMITING.md)).
- **Side effects / ограничения:** генерирует 6-значный код через `crypto.randomInt`, сохраняет в Auth `app_metadata` (`whatsapp_link_otp`, пишет только service role, [profileWhatsAppOtpStore](../../apps/web/src/lib/profileWhatsAppOtpStore.ts)) HMAC кода, номер, срок +10 минут и счётчик попыток, затем отправляет WhatsApp template; сам код нигде не хранится. Route требует настроенных секрета HMAC и auth template. Неуспешная отправка не отменяет уже сохранённую запись: новый код её заменит.

<!-- api-contract: POST /api/whatsapp/verify-otp -->
### POST `/api/whatsapp/verify-otp`

Цепочка: [route](../../apps/web/src/app/api/whatsapp/verify-otp/route.ts) → [HTTP](../../apps/web/src/lib/whatsAppVerifyOtpHttpService.ts) → [route result](../../apps/web/src/lib/whatsAppVerifyOtpRouteService.ts) → [verifyExistingWhatsAppOtp](../../apps/web/src/lib/whatsAppVerifyOtpService.ts) / [identity ownership](../../apps/web/src/lib/whatsAppIdentityOwnershipService.ts).

- **Auth / input:** Bearer мобильного приложения (B5) или cookie session; JSON `code`, ожидается строка из 6 цифр. `phone` в body не используется: HMAC кода, срок, номер и число попыток берутся из Auth `app_metadata`, куда пользователь писать не может. TypeScript cast не является полной runtime схемой; service проверяет regex и сравнивает HMAC за постоянное время.
- **Success:** `200 S({message: "WhatsApp номер подтвержден"})`. Нет `session`, access token или refresh token.
- **Errors:** 400 `validation` для invalid JSON или `details.code`: `invalid_code`, `no_code`, `expired`, `wrong_code`, `invalid_phone`; 401 `auth`; 409 `conflict` / `whatsapp_identity_already_linked`; 429 `rate_limit` / `too_many_attempts`; 503 `internal` / `otp_secret_not_configured`; 500 `internal` / `otp_load_failed`, `otp_attempt_save_failed`, `auth_owner_lookup_failed`, `profile_lookup_failed`, `auth_phone_release_failed` либо `update_failed`.
- **Limiter:** `auth/route` 5 / 15 минут на сессию, адресный backstop ×20 (`perSession`, пакет 3B), prefix `api/whatsapp/verify-otp`; счетчик независим от send-otp. На один код — 5 попыток, после них нужен новый.
- **Side effects / ограничения:** owner lookup признаёт хозяином номера только профиль с привязкой, подтверждённой WhatsApp-кодом, и аккаунт с подтверждённым телефоном (`find_accounts_by_contact`); неподтверждённый `auth.users.phone`, `user_metadata.phone` и `profiles.phone` не учитываются (ENG-70). Если вместо ранее подтверждённого номера подтверждается другой, прежний сначала освобождается из Auth-записи (`release_auth_phone`, API-10). Затем service обновляет `profiles.whatsapp_phone` и `whatsapp_verified` и стирает запись кода. Ошибка очистки лишь логируется; операции не объединены транзакцией.

## Граница проверки

Это source-level справочник текущего поведения, включая ошибки и отсутствующие гарантии. Runtime запросы, отправки OTP/email, входы, cron, DB/RLS и нагрузка при подготовке не запускались. Емкость — **NOT_MEASURED**. Исправление описания не закрывает OPEN findings и не меняет [текущий статус проекта](../PROJECT_STATUS.md). Эксплуатационные prerequisites и неизвестные параметры среды — [OPERATIONS.md](../OPERATIONS.md).

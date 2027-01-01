# Служебные маршруты, телеметрия и дополнительная конфигурация

Статус: контракты сверены по route → HTTP → service 1 ноября 2026. Runtime с реальными внешними сервисами NOT_RUN. [Индекс API](../../API_DOCUMENTATION.md), [полный каталог](ROUTE_CATALOG.md).

Успех общих helpers — HTTP 200, `{ ok: true, data? }`; исключения обрабатываются [apiErrorHandler](../../apps/web/src/lib/apiErrorHandler.ts). Это не гарантия единого кода ошибки во всех ветках. Указанные ниже вызовы Graph API, Telegram и SQL являются эффектами реализации; при документировании они не выполнялись.

## Обновление филиала

<!-- api-contract: POST /api/branches/[id]/update -->

`POST /api/branches/[id]/update`: [route](../../apps/web/src/app/api/branches/[id]/update/route.ts), [HTTP](../../apps/web/src/lib/branchUpdateHttpService.ts), [service](../../apps/web/src/lib/branchUpdateService.ts).

- Доступ: cookie manager context, затем проверка принадлежности филиала бизнесу. Limiter normal с отдельным method/routeId budget; [условия429/503](../../RATE_LIMITING.md).
- Вход: path id; непустой JSON object по [branchUpdateSchema](../../apps/web/src/lib/validation/businessUpdateSchemas.ts). Все поля optional; name при передаче — непустая строка, boolean поля не приводятся из строк. Неизвестные ключи, неверные типы и malformed JSON дают 400 до записи.
- Семантика PATCH: меняются только переданные поля. Null очищает nullable contact/address; lat и lon передаются вместе двумя числами либо двумя null. `city` (`osh`, `bishkek`, `other` или `null`) — город для рейтинга мастеров ([RATINGS_V2](../RATINGS_V2.md)); если его не передали, а у филиала города нет, новые координаты задают его (до 40 км от центра Оша или Бишкека, иначе `other`). Отсутствующие поля сохраняются; directory_links заменяется целиком только при явной передаче.
- Успех: `{ ok: true }`. Нет филиала — 404; отказ принадлежности/ошибка её проверки — 403; валидация и ошибка update — 400. Affected rows после precheck отдельно не проверяются; удаление между проверкой и update остаётся ограничением.

## Пересчёт аналитики

<!-- api-contract: GET /api/cron/analytics/daily -->
<!-- api-contract: POST /api/cron/analytics/daily -->
<!-- api-contract: GET /api/cron/analytics/hourly-load -->
<!-- api-contract: POST /api/cron/analytics/hourly-load -->

GET и POST каждого пути вызывают одинаковую цепочку; тело POST не используется.

| Путь | Источники | Эффект и успех |
| --- | --- | --- |
| `/api/cron/analytics/daily` | [route](../../apps/web/src/app/api/cron/analytics/daily/route.ts), [HTTP](../../apps/web/src/lib/analyticsDailyCronHttpService.ts), [service](../../apps/web/src/lib/analyticsDailyCronService.ts) | Пересчёт business_daily_stats; `data.message`, `data.results[]` с date/updated |
| `/api/cron/analytics/hourly-load` | [route](../../apps/web/src/app/api/cron/analytics/hourly-load/route.ts), [HTTP](../../apps/web/src/lib/analyticsHourlyLoadCronHttpService.ts), [service](../../apps/web/src/lib/analyticsHourlyLoadCronService.ts) | Пересчёт почасовых агрегатов; та же форма message/results |

Доступ: точное сравнение Authorization с Bearer CRON_SECRET, fallback VERCEL_CRON_SECRET; несовпадение — 401. С 2026-11-10 [общий guard](../../apps/web/src/lib/cronAuthorization.ts) закрывает доступ при отсутствующем, пустом, пробельном или окружённом пробелами secret до создания DB client; exact bearer сравнивается через timingSafeEqual. Проверка отказов — [mocked HTTP tests](../../apps/web/src/__tests__/lib/cronAuthorization.test.ts), не проверка deployment. Limiter в routes отсутствует.

Сверено и проверено изолированно 2026-11-10. Явный query требует обе существующие даты, start ≤ end и не более 366 включительных дней; неверный диапазон — 400. Без дат пересчитываются три предыдущие календарные даты, чтобы повторный запуск захватил завершённые сутки западных часовых поясов. [Выбор дат](../../apps/web/src/lib/analyticsReportDates.ts).

Каждый день заменяется отдельной SQL-транзакцией: полные SQL-агрегаты, upsert текущих и удаление устаревших buckets. Границы — [полночь, следующая полночь) в businesses.tz с fallback TZ, включая DST и микросекунды. Ошибка источника/записи прерывает диапазон с non-success; уже законченные даты не откатываются. Почасовая модель объединяет оба повторения часа при осеннем DST. Revenue — оценка confirmed/paid по promotion.final_amount либо текущей цене услуги, не подтверждённые денежные поступления. [SQL и grants](../../supabase/migrations/20261110110000_reporting_completeness.sql), [изолированный PostgreSQL runner](../../scripts/test-reporting-completeness.mjs). Remote deployment и длительность на реальном объёме этими проверками не подтверждены.

Фактическая регистрация расписания и last-success проверяются отдельно: [CRON_SETUP](../../CRON_SETUP.md). Наличие этих routes не означает наличие scheduler.

Автозакрытие смен использует [claim/snapshot SQL](../../supabase/migrations/20261110113000_shift_close_backlog.sql) и [service](../../apps/web/src/lib/closeShiftsCronService.ts): максимум 25 смен, lease 5 минут, SKIP LOCKED и приоритет ещё не обработанных перед старыми неудачами. Общий budget 45 секунд ограничивает HTTP RPC через AbortSignal и deadline race: claim/commit максимум 10 секунд, release максимум 3 секунд и не дольше оставшегося бюджета. Незапущенные claims освобождаются, если осталось время; иначе истекают по lease. Ответ дополняют attempted/pending/hasMore. SQL Close сохраняет revision fence; непустой paid/confirmed день с пустым ledger даёт needs_review и остаётся открытым. Граница закрытия — midnight после shift_date в timezone бизнеса; ошибка timezone явно сообщает non-success и не блокирует корректные бизнесы. Таймаут commit означает outcome_unconfirmed: он не засчитывается как закрытие и не повторяется с новой revision в этом запуске. Следующий проход читает сохранённое состояние после lease. [Deadline adapter](../../apps/web/src/lib/staffShift/rpcDeadline.ts), [SQL lock/statement limits](../../supabase/migrations/20261110114000_finance_calendar.sql). [Изолированные race/DST проверки](../../scripts/test-shift-close-backlog.mjs).

## Очистка и анонимизация

<!-- api-contract: GET /api/cron/data-retention -->

`GET /api/cron/data-retention`: [route](../../apps/web/src/app/api/cron/data-retention/route.ts), [HTTP](../../apps/web/src/lib/dataRetentionCronHttpService.ts), [service](../../apps/web/src/lib/dataRetentionCronService.ts).

Та же cron-аутентификация; query/body не задают правила retention, limiter отсутствует. По очереди вызываются пятнадцать RPC очистки, анонимизации и завершения удаления аккаунтов, включая bounded inbox/outbox pruning независимо от enabled flags отправляющих worker, затем четыре задачи на сервере. Сроки и состав операций — [DATA_RETENTION](../../DATA_RETENTION.md).

Успех возвращает `data.message` и подтверждённые целые неотрицательные счётчики. Ошибка отдельного RPC либо неверный счётчик даёт internal/500, `details` сохраняет успешные счётчики и `*_error`. Транспортное исключение останавливает обработку с неподтверждённым исходом; повтор шага внутри запроса не выполняется. Предшествующие изменения не откатываются общей транзакцией. Tracking сохраняет неуспех; недоступный tracking даёт503. Это изменяющая данные операция, несмотря на GET.

## События воронки

<!-- api-contract: POST /api/funnel-events -->

`POST /api/funnel-events`: [route](../../apps/web/src/app/api/funnel-events/route.ts), [HTTP](../../apps/web/src/lib/funnelEventsHttpService.ts), [schema/service](../../apps/web/src/lib/funnelEventsService.ts).

**Пакет (аудит A14, 21.12.2026).** Тело — одно событие (приложение, старые страницы) или `{ "events": [...] }` до 10 событий (`FUNNEL_BATCH_MAX`). Пакет читается до 40 КБ, каждое событие — не больше 4 КБ JSON (иначе 413); одно невалидное событие (`events.<i>.<поле>` в `fields`), пустой или длинный список — 400, ничего не записано. События проверяются и записываются по очереди с теми же правилами, что одиночное; первая ошибка (403, 503, 500) прерывает запрос. Ответ пакета — `{ ok: true, data: { stored, skipped } }`, одиночного — прежний. Сайт ([funnelEvents](../../apps/web/src/lib/funnelEvents.ts)) копит шаги визита и шлёт их одним запросом через 4 с после первого шага, при 10 шагах и когда страницу закрывают или прячут (`keepalive`).

Session не нужна, но с API-09 действует limiter `telemetry` (30 в минуту на маршрут и IP, счёт в памяти сервера; было 120, снижено в security package 1 от 1 декабря 2026). Тело — только `application/json` не больше 4 КБ ([telemetryIngest](../../apps/web/src/lib/telemetryIngest.ts): 415, 413, 400 на невалидный JSON). funnelEventSchema закрыта и ограничена: event_type из enum, source public/quickdesk, biz_id UUID, session_id `^[A-Za-z0-9_-]{1,64}$`; опциональны branch/service/staff/booking IDs, до 20 service_ids и services_count, slot_start_at только дата-время, user_agent/referrer до 500 на входе, хранятся укороченными (user_agent — 256 символов, referrer — только origin и path, без query/fragment, до 256), плоская metadata (до 20 коротких ключей со скалярными значениями и не больше 1 КБ JSON, иначе 400). `booking_success` требует booking_id. `timestamp` принимается и игнорируется. События с source `quickdesk` принимаются только от руководителя или активного мастера этого бизнеса (cookie или Bearer), иначе 403 (503, если проверку не выполнить).

При отсутствии service key ответ — `{ ok: true, data: { skipped: true } }`; запись не выполняется. Тот же ответ без записи (молча, [telemetryIngest](../../apps/web/src/lib/telemetryIngest.ts)): событие с source public для бизнеса, который не существует или не одобрен (`businesses.is_approved`, проверка кешируется на минуту), и повтор того же события — тот же (session_id, event_type, biz_id, booking_id) в течение 10 минут на том же сервере; повтор считается после проверок доступа, так что отклонённое событие не скрывает следующее настоящее. Без доверенного адреса в production — 503. При успешном insert в funnel_events — `{ ok: true }`; отказ БД (ограничение, чужой филиал/услуга/мастер — `TENANT_REFERENCE_MISMATCH`) — validation/400, прочая ошибка — internal/500, текст БД в ответ не попадает. created_at ставит БД. Миграция `20261118220000_analytics_ingest_guards.sql` снимает клиентские права на таблицу, ограничивает размер metadata и проверяет принадлежность ссылок бизнесу события.

## Проверка доступности

<!-- api-contract: GET /api/health -->

`GET /api/health`: [route](../../apps/web/src/app/api/health/route.ts). Публичный, без входа, базы и сессии; ответ 200 `{"ok":true}`, `Cache-Control: no-store`. Адрес для монитора доступности: Sentry Uptime «Kelchi uptime (/api/health)» в проекте kezek-web проверяет его раз в 5 минут с 21.12.2026. Раньше монитор открывал главную каждую минуту, а это полная отрисовка страницы, около 0,15 с Vercel Active CPU за раз и 3,5 минуты в день из лимита Hobby.

С 22.12.2026 запросы с User-Agent `SentryUptimeBot/…` на этот адрес получают лёгкую страницу `/uptime` ([page](../../apps/web/src/app/uptime/page.tsx), правило `beforeFiles` в `next.config.ts`), остальные — прежний JSON. Причина: страницы работают в отдельной функции Vercel, между визитами она останавливалась, и первый посетитель ждал около 2,5 с. Проверка раз в 5 минут держит её запущенной и заодно замечает, если перестали открываться сами страницы. По той же причине эти запросы проходят через middleware (отдельное правило в `config.matcher`): его запуск добавлял к первой странице ещё около секунды.

Со 2 января 2027 middleware для этих же запросов задаёт базе один дешёвый публичный вопрос ([uptimeDatabase](../../apps/web/src/lib/uptimeDatabase.ts), W-028). Нет ответа дважды по 4 секунды — `503 {"ok":false,"error":"database"}`, и Sentry сообщает о падении. Адрес монитора для этого менять не нужно. Остальные клиенты получают прежний JSON без вопроса к базе.

## Frontend metrics

<!-- api-contract: POST /api/metrics/frontend -->

`POST /api/metrics/frontend`: [route](../../apps/web/src/app/api/metrics/frontend/route.ts), [HTTP](../../apps/web/src/lib/frontendMetricsHttpService.ts), [service/types](../../apps/web/src/lib/frontendMetricsService.ts).

Браузер шлёт успешные замеры только с одной страницы из двадцати (`FRONTEND_METRIC_SHARE` = 0.05, решение на загрузку страницы), неудачи — всегда: каждый замер — платный вызов сайта. Публичный collector; 30 в минуту на сессию или адрес, счёт в памяти сервера; production требует trusted ingress, а сам замер — общий Redis. Строгая [схема](../../apps/web/src/lib/performanceCore.ts): только {operation,value,success}; operation входит в client allowlist, value конечный неотрицательный и ограниченный, success boolean. Дополнительные поля, server labels, массивы, неверный JSON и body более 1024 bytes отклоняются 400; чтение body ограничено 1 s.

[Service](../../apps/web/src/lib/frontendMetricsService.ts) ожидает ack агрегата в [Redis store](../../apps/web/src/lib/performanceStore.ts). Успех — {ok:true,data:{recorded:true,source:'client'}}, failure store — 503. Supabase/user lookup и raw log_frontend_metric write удалены. IDs/IP/user-agent/URL/metadata не хранятся. Browser values остаются недоверенными, но не могут попасть в server financial series; Retention и точная граница — [PERFORMANCE_MONITORING](../../PERFORMANCE_MONITORING.md).

## OpenAPI JSON

<!-- api-contract: GET /api/swagger.json -->

`GET /api/swagger.json`: [route](../../apps/web/src/app/api/swagger.json/route.ts), [spec builder](../../apps/web/src/lib/swagger.ts). На проде (`VERCEL_ENV=production`) маршрут и страница `/api-docs` отвечают 404: карта API публикуется только в превью и локально (аудит A18, 21.12.2026). Входов, auth и limiter в handler нет. Ответ — OpenAPI 3.0.3 object в корне JSON, без `ok/data`. Runtime импортирует сохранённый JSON artifact; не читает filesystem, cwd или env для построения спецификации.

[UI](../../apps/web/src/app/api-docs/page.tsx) проверяет HTTP status и форму документа через [consumer boundary](../../apps/web/src/lib/openApiDocument.ts), отклоняет error/success envelopes и пустой каталог. Swagger отображается без Try it out. SDK строится offline из отдельного reviewed subset; полный inventory не выдаётся за типизированный контракт. Источники, проверки и ограничения — [SWAGGER_SETUP](../../SWAGGER_SETUP.md).

## Telegram webhook

<!-- api-contract: POST /api/webhooks/telegram -->

`POST /api/webhooks/telegram`: [route](../../apps/web/src/app/api/webhooks/telegram/route.ts), [HTTP и dispatch](../../apps/web/src/lib/telegramWebhookHttpService.ts).

Если TELEGRAM_WEBHOOK_SECRET не задан — service_unavailable/503. Иначе x-telegram-bot-api-secret-token сравнивается с учётом длины и timingSafeEqual; несовпадение — forbidden/403. Session и limiter не используются. JSON трактуется как TelegramUpdate с message/callback_query; строгая Zod-схема не применяется.

Сначала обрабатываются profile-link и web-login, затем [«Запись через Telegram»](../assistant/TELEGRAM_ASSISTANT.md), далее /start mobile и callback подтверждения. Ассистент берёт в личном чате ссылку `/start kb1_<код>_<язык>`, кнопки `kb1:…` и, когда включены развёртывание и платформа, свои команды, свободный текст, контакт и медиа; ссылки и кнопки входа (`kl1`, `kw1`, `km1`) он не берёт никогда. Сообщение сохраняется через `telegram_assistant_receive`, ответ готовит воркер после ответа вебхука (`after()`, `maxDuration` 300 с). Выключен или нет миграции — всё как без него, только на `kb1` бот отвечает «сейчас недоступна». Сбой сохранения — одна повторная попытка, затем «попробуйте ещё раз» и тот же 200. Выполняются изменения auth attempts, audit и ответы/редактирование сообщений бота. Подробные auth-переходы — [CLIENT_AND_AUTH_FLOWS](CLIENT_AND_AUTH_FLOWS.md). Нераспознанное обновление может завершиться без действия.

Любое сообщение в личном чате с ботом заодно говорит, что писать этому человеку снова можно: если Telegram раньше отказал и Kelchi выключил его в профиле, переключатель включается ([openTelegramChat](../../apps/web/src/lib/notifications/README.md#кому-пишем-в-whatsapp)). Нажатие кнопки этого не делает. Сбой этой записи остаётся в журнале и ответа бота не задерживает.

Успех — `{ ok: true, success: true }`; ошибки внешних сервисов/JSON идут через общий exception wrapper. Ответ 200 не гарантирует, что каждый неизвестный update имел эффект.

## WhatsApp diagnostics

<!-- api-contract: GET /api/whatsapp/diagnose -->
<!-- api-contract: GET /api/whatsapp/get-business-account -->
<!-- api-contract: GET /api/whatsapp/get-phone-numbers -->
<!-- api-contract: GET /api/whatsapp/test -->

С 2026-11-09 все четыре handler требуют cookie session и global super_admin **текущего** пользователя через [adminHttpAccess](../../apps/web/src/lib/adminHttpAccess.ts) до чтения server config и обращения к провайдеру. Отсутствующая identity → 401, неподходящая роль → 403, ошибка role lookup → 503; проверки с закрытым отказом покрыты [изолированными tests](../../apps/web/src/__tests__/api/admin/privileged-diagnostics-access.test.ts). Deployed ingress и реальные Graph API credentials этим не проверены.

| Путь | Вход, limiter | Ответ, ограничения и источники |
| --- | --- | --- |
| `/api/whatsapp/diagnose` | Без входов, normal limiter | При отсутствии access token — internal/500; иначе data с tokenCheck/businessAccounts/phoneNumbers/currentPhoneNumberId/recommendations и итогом из [service](../../apps/web/src/lib/whatsAppDiagnoseService.ts). Вызывает Graph API; отдельные отказы входят в данные при HTTP 200. [route](../../apps/web/src/app/api/whatsapp/diagnose/route.ts), [HTTP](../../apps/web/src/lib/whatsAppDiagnoseHttpService.ts), [route service](../../apps/web/src/lib/whatsAppDiagnoseRouteService.ts) |
| `/api/whatsapp/get-business-account` | Без входов, без limiter | Читает бизнесы через серверный token, выбирает первый и запрашивает телефоны. data.business_accounts, при наличии selected_account/phone_numbers/instructions; отдельный отказ телефонов может дать пустой список. [route](../../apps/web/src/app/api/whatsapp/get-business-account/route.ts), [HTTP](../../apps/web/src/lib/whatsAppAccountLookupHttpService.ts), [service](../../apps/web/src/lib/whatsAppAccountLookupService.ts) |
| `/api/whatsapp/get-phone-numbers` | Query account_id обязателен, normal limiter | Нет account_id — validation/400; нет token — internal/500. Успех data.phone_numbers/message/instructions либо data.data с нестандартным provider payload. Отказ Graph API передаёт provider HTTP status с error validation. [route](../../apps/web/src/app/api/whatsapp/get-phone-numbers/route.ts), HTTP/service — предыдущая строка |
| `/api/whatsapp/test` | Без входов, без limiter | data.configured/details/message/troubleshooting. Проверяет наличие env и цифровой phone ID; не связывается с провайдером. Возвращает phone ID и признаки наличия настроек, но не значения access/verify token. [route](../../apps/web/src/app/api/whatsapp/test/route.ts), [HTTP](../../apps/web/src/lib/whatsAppTestHttpService.ts), [service](../../apps/web/src/lib/whatsAppTestService.ts) |

`configured:true` в test означает только локальную проверку строк. Эти endpoints не следует считать подтверждением готовности интеграции, корректных прав провайдера или доставки сообщения.

## Android App Links

<!-- api-contract: GET /.well-known/assetlinks.json -->

| Часть | Контракт |
| --- | --- |
| Доступ/вход | Публичный, без сессии и тела |
| Успех | 200 JSON: одно утверждение `delegate_permission/common.handle_all_urls` для пакета `kg.kezek.app` с отпечатками SHA-256 из `ANDROID_APP_LINK_SHA256_FINGERPRINTS` (через запятую); `Cache-Control: public, max-age=3600` |
| Ошибки | 404 без тела, пока переменная не задана или хотя бы один отпечаток не в формате `AB:CD:…` из 32 байт |
| Ограничения | Отпечаток относится к ключу подписи сборки (EAS: `eas credentials`), поэтому задаётся в окружении, а не в коде. Без файла Android открывает ссылки в браузере. iOS Universal Links требуют отдельно Team ID и entitlement `associatedDomains` |

Android проверяет этот файл, чтобы ссылки `https://kelchi.kg/booking/<id>` и `/b/<slug>` открывались в приложении (MOB-05; `autoVerify` в [app.json](../../apps/mobile/app.json)). Источники: [route](../../apps/web/src/app/.well-known/assetlinks.json/route.ts), [утверждения](../../apps/web/src/lib/androidAssetLinks.ts).

## Проверка сети: DNS адреса Supabase

<!-- api-contract: GET /api/network-check/dns -->

| Часть | Контракт |
| --- | --- |
| Доступ/вход | Публичный, без сессии; query, заголовки и тело не читаются. Limiter public (10 запросов в минуту) с budget маршрута; [условия 429/503](../../RATE_LIMITING.md) |
| Что делает | Ищет в DNS только один хост — из серверного `NEXT_PUBLIC_SUPABASE_URL` (A и AAAA, тайм-аут 2,5 с), со стороны Vercel, а не из сети посетителя |
| Успех | 200 `{ ok: true, data: { host, ipv4: string[], ipv6: string[], ms } }`; нет AAAA — пустой `ipv6` |
| Ошибки | Ни одного адреса — 502 `{ ok: false, error: 'dns_failed', message, details: { code, ms } }`, где `code` — только код резолвера (`ENOTFOUND`, `ETIMEOUT`, …), без текста ошибки; неверный URL в env — `code: 'CONFIG'` |
| Ограничения | Все ответы, включая 429/503, с `Cache-Control: no-store, max-age=0`. IP и user-agent не сохраняются и не логируются (limiter хранит только хеш) |

Ответ показывает страница [/network-check](../../apps/web/src/app/network-check/NetworkCheckClient.tsx) рядом с проверками из браузера (R25-31, шаг 0 в [SUPABASE_ACCESS_OPTIONS](../SUPABASE_ACCESS_OPTIONS.md)). Источники: [route](../../apps/web/src/app/api/network-check/dns/route.ts), [service](../../apps/web/src/lib/networkCheckDnsService.ts), [тесты](../../apps/web/src/__tests__/api/network-check/dns.test.ts).

## Неизвестные пути API

<!-- api-contract: GET /api/[...path] -->
<!-- api-contract: POST /api/[...path] -->
<!-- api-contract: PUT /api/[...path] -->
<!-- api-contract: PATCH /api/[...path] -->
<!-- api-contract: DELETE /api/[...path] -->
<!-- api-contract: GET /admin/api/[...path] -->
<!-- api-contract: POST /admin/api/[...path] -->
<!-- api-contract: PUT /admin/api/[...path] -->
<!-- api-contract: PATCH /admin/api/[...path] -->
<!-- api-contract: DELETE /admin/api/[...path] -->
<!-- api-contract: GET /dashboard/api/[...path] -->
<!-- api-contract: POST /dashboard/api/[...path] -->
<!-- api-contract: PUT /dashboard/api/[...path] -->
<!-- api-contract: PATCH /dashboard/api/[...path] -->
<!-- api-contract: DELETE /dashboard/api/[...path] -->

Пути под `/api`, `/admin/api` и `/dashboard/api`, которым не соответствует ни один маршрут, отвечают на любой метод JSON `404 / not_found` (`{"ok":false,"error":"not_found","message":"Unknown API endpoint"}`) из [catch-all](../../apps/web/src/app/api/[...path]/route.ts) через [unknownApiRoute](../../apps/web/src/lib/unknownApiRoute.ts) (API-12). Раньше Next.js отдавал HTML-страницу «не найдено», для POST — со статусом 200, и клиент API принимал опечатку или удалённый endpoint за успех. Существующие маршруты (статические и с параметрами) имеют приоритет над catch-all.

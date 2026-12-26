# Ограничение частоты API-запросов

Статус: reference. Сверено 2026-11-10; ключи за CGNAT — 2026-12-01 (пакет безопасности 3B); счёт в памяти и цена хранилища — 2026-12-26. Владелец: Engineering / эксплуатация. Источник реализации — [rateLimit.ts](apps/web/src/lib/rateLimit.ts); вход — [OPERATIONS](docs/OPERATIONS.md). Фактические Redis и ingress deployment здесь не подтверждены.

Этот limiter применяется к выбранным handlers. Он не задаёт предел нагрузки приложения и не доказывает защиту от DDoS.

## Идентичность маршрута и квоты

Каждый `withRateLimit(req, config, handler, routeId)` требует явный стабильный шаблон пути. Ключ включает HTTP method, routeId, optional bounded sub-action `keyPrefix` и hash идентификатора. Query string и конкретный UUID вместо `[id]` не создают новую квоту. [AST inventory test](apps/web/src/__tests__/lib/rateLimitRouteInventory.test.ts) проверяет route callsites, включая `.tsx`. Новый маршрут должен передавать собственный шаблон, например:

```typescript
withRateLimit(req, RateLimitConfigs.normal, handler, '/api/example/[id]');
```

`routeRateLimit(subAction, base, overrides)` сохраняет возможность отдельного счётчика для ограниченного набора действий внутри одного endpoint. Нельзя строить subAction из произвольного query/body. `identifier` допустим для уже проверенной сервером личности; decoded JWT без проверки и пользовательские headers не являются verified identity.

| Пресет | Запросов | Окно | Применение |
| --- | ---: | ---: | --- |
| `public` | 10 | 60 секунд | Некоторые публичные endpoints |
| `publicRead` | 300 | 60 секунд | Анонимное чтение: каталог, карта, свободное время, часы филиала, рейтинг. **В памяти** (раздел ниже) |
| `read` | 30 | 60 секунд | Чтения вошедшего человека, в том числе те, что открытая страница повторяет сама. `perSession`, **в памяти** |
| `critical` | 5 | 60 секунд | Критичные действия; scope определяется callsite. `perSession` |
| `normal` | 30 | 60 секунд | Обычные действия. `perSession` |
| `auth` | 5 | 15 минут | Выбранные auth actions |
| `authenticatedIngress` | 600 | 60 секунд | Предварительный IP budget четырёх финансовых mutations ниже |
| `telemetry` | 30 | 60 секунд | Публичные analytics beacons: `/api/funnel-events`, `/admin/api/analytics/track` (API-09; было 120, снижено 1 декабря 2026). **В памяти.** Дополнительно одинаковое событие сессии (session_id, event_type, biz_id) пишется раз в 10 минут ([telemetryIngest](apps/web/src/lib/telemetryIngest.ts), тоже в памяти), metadata до 1 КБ, user_agent/referrer хранятся укороченными, события неодобренных бизнесов отбрасываются |

Методы и маршруты изолированы: telemetry не расходует budget auth или finance. Это не означает, что каждый endpoint проекта уже имеет limiter.

После verified staff/manager context четыре mutations — staff Open, Save, Close и manager Close — проверяют отдельные principal и tenant budgets. Principal key содержит verified user + business, tenant key — verified business. User quota: 5/min для Open/Close, 30/min для Save; tenant quota — user quota × 60. Обе квоты проверяются одной атомарной операцией. Отказ по одной не расходует другую: исчерпавший свою квоту пользователь не может повторными отказами потратить остаток коллег.

Предварительный ingress budget 600/min выше пользовательского: допускает до 120 полных critical user budgets либо 20 Save budgets за общим NAT на одном маршруте. Это начальная настройка защиты от частоты запросов, а не измеренная ёмкость или гарантия для любого офиса. Для большего NAT/бизнеса требуется согласованная настройка с наблюдением 429 и latency. Остальные authenticated endpoints могут пока иметь только ingress или существующий per-user limiter; не переносить указанные четыре post-auth guarantees на весь API.

## Пользователи за одним адресом (CGNAT), пакет 3B

Мобильные операторы Кыргызстана выводят многих абонентов через один внешний адрес. Чистый лимит на адрес тогда делит одну квоту между незнакомыми людьми. Правило с 1 декабря 2026:

- **Запрос с сессией** на маршруте с `perSession` (пресеты `normal`, `critical` и явно помеченные маршруты) списывает два бюджета атомарно: на сессию — `maxRequests`, и адресный backstop — `maxRequests × 20` (`SESSION_INGRESS_MULTIPLIER`). Ключ сессии — SHA-256 Bearer-токена приложения или cookie `sb-…-auth-token` сайта ([getSessionRateLimitKey](apps/web/src/lib/rateLimit.ts)). Это не проверенная личность: обработчик проверяет сессию сам. Выдуманный токен получает отдельную корзину, но остаётся внутри адресного backstop; чужой бюджет потратить нельзя, потому что для этого нужен точный токен владельца (поэтому ключ — не `sub` из непроверенного JWT).
- **Запрос без сессии** на тех же маршрутах — прежний бюджет на адрес (отдельный счётчик от backstop сессий).
- **Попытка входа без сессии** (`credential`: секрет, который знает только этот телефон) — те же два бюджета: на попытку и адресный backstop ×20. В салоне несколько человек входят одновременно через один Wi-Fi, и опрос «подтвердили ли вход» у одного не должен останавливать остальных.
- Пресет `auth` по умолчанию остаётся на адрес; маршруты, где обработчик требует вход, помечены `perSession` явно.
- Проверенный principal (user + business) после контекста — у финансовых mutations смены и у загрузок фото ([staff avatar](apps/web/src/lib/staffAvatarUploadHttpService.ts), [логотип салона](apps/web/src/app/api/dashboard/business-logo/route.ts): 10 за 10 минут).
- Чувствительные анонимные действия (коды, вход) дополнительно ограничены по телефону/аккаунту в общем хранилище (раздел ниже) или криптографически (подпись Telegram + однократность, PKCE), поэтому их адресный лимит поднят до 20 / 15 минут.

| Маршрут | Ключ | Лимит |
| --- | --- | --- |
| все `publicRead` | адрес, **в памяти** | 300 / мин (было 10) |
| все `read`: списки записей приложения, живая очередь, приглашения, акции филиала, сводка недели, поиск заведений, панели администратора | сессия + адрес, **в памяти** | 30 / мин на сессию, 600 / мин на адрес; без сессии 30 / мин на адрес; `/api/bookings/[id]/move` — 90 / мин на сессию |
| `/api/quick-book-guest` | адрес | 30 / мин (было 10); плюс Turnstile и SQL-лимиты телефона и бизнеса |
| `/api/quick-hold`, `/api/bookings/[id]/reschedule` | сессия + адрес | 10 / мин на сессию, 200 / мин на адрес |
| все `normal` (действия в кабинетах и у клиента) | сессия + адрес | 30 / мин на сессию, 600 / мин на адрес; без сессии 30 / мин на адрес |
| все `critical` | сессия + адрес | 5 / мин на сессию, 100 / мин на адрес |
| `/api/auth/telegram/link`, `/api/user/update-phone`, `/api/auth/yandex/link/start`, `/api/whatsapp/send-otp`, `/api/whatsapp/verify-otp` | сессия + адрес | 5 / 15 мин на сессию, 100 / 15 мин на адрес; WhatsApp — плюс лимиты аккаунта/номера |
| `/api/auth/telegram/login`, `/api/auth/yandex/start`, `/api/auth/mobile-exchange`, `/api/auth/telegram/mobile/start`, `/api/auth/whatsapp/mobile/start` | адрес | 20 / 15 мин (было 5, 5, 5, 8, 10) |
| `/api/auth/telegram/web-login` | новая попытка — адрес; остальное — попытка + адрес | 20 / 15 мин (было 5); опрос 40 / мин (**в памяти**), завершение и отмена 10 / мин на попытку, ×20 на адрес |
| `/api/auth/telegram/mobile/status` | попытка + адрес, **в памяти** | 60 / мин на попытку, 1200 / мин на адрес (было 60 / мин на адрес) |
| `/api/auth/whatsapp/mobile/verify`, `/api/auth/telegram/mobile/confirm`, `/callback` | адрес | 20 / 15 мин (без изменений) |
| `/api/staff/avatar/upload`, `/api/dashboard/business-logo` | адрес, затем principal | 600 / мин на адрес; 10 / 10 мин на пользователя в бизнесе |
| `/api/reception/door`, `/api/reception/day` | ключ планшета + адрес, **в памяти** | 120 / мин на планшет, 600 / мин на адрес |
| `/api/reception/session`, `/api/reception/pair/claim` и остальные вопросы планшета | адрес, **в памяти** | 600 / мин на адрес; команды с рабочего экрана — ещё 40 / мин на человека в общем хранилище |
| `/api/queue/desk` (GET) | сессия + адрес, **в памяти** | 40 / мин на сессию, 600 / мин на адрес; без сессии только адрес |
| `/api/dashboard/reception/day` | сессия + адрес, **в памяти** | 60 / мин на сессию, 600 / мин на адрес |
| `/api/client-chats`, `/api/client-chats/[id]`, `/api/public/salons/[slug]/assistant/staff` (GET) | аккаунт + адрес, **в памяти** | 60 / мин на аккаунт, 600 / мин на адрес |

**Счёт в памяти** (`inMemory: true` у пресета; отдельные бюджеты — `checkMemoryRateLimits`; 25–26 декабря 2026) — у всего, что страница спрашивает или сообщает сама, без действия человека:

- просмотр: каталог, карта, свободное время, рейтинг, списки и карточки кабинета (`publicRead`, `read`);
- опрос: ресепшен (раз в 2–15 секунд планшет, раз в минуту мастера рядом с QR, раз в 3–6 секунд телефон у планшета, раз в полминуты день владельца), живая очередь (раз в 15 секунд), переписка (раз в 5 секунд открытый разговор, раз в 20 секунд список), «подтвердили ли вход» через Telegram (раз в 2,5 секунды), панели администратора (раз в 30 секунд);
- маячки: посещения, шаги записи, замеры скорости (`telemetry`).

Всё, что меняет данные, впускает человека, отправляет код или даёт перебирать чужие данные, считает общее хранилище. Новый `GET` с общим счётчиком не пройдёт [AST inventory test](apps/web/src/__tests__/lib/rateLimitRouteInventory.test.ts), пока его нет в списке `SHARED_READS`.

Каждый сервер считает отдельно, поэтому это не замок, а защита от сбившейся страницы: маршрут сам узнаёт вызывающего по секрету (сессия, ключ планшета, код с QR). Когда в памяти сервера уже 10 000 счётчиков, новый читатель проходит без счёта: отказ закрыл бы каталог всем из-за одного бота.

### Цена общего хранилища

Upstash [считает каждый вызов внутри скрипта](https://upstash.com/docs/redis/overall/billing): `EVAL` — одна команда плюс по одной за каждый `redis.call`. До 26 декабря 2026 здесь было написано, что проверка — это одна команда; это было неверно (B-085).

| Что | Команд раньше | Команд теперь |
| --- | ---: | ---: |
| Проверка с одним счётчиком: первая в окне / следующие | 6 / 5 | 2 / 3 |
| Проверка с двумя (сессия и адрес): первая в окне / следующие | 11 / 9 | 3 / 5 |
| Отказ: первый / повторы до конца окна | 3–5 / 3–5 | 5–8 / 0: сервер помнит отказ |
| Замер скорости: первый в минуте / следующие | 11 / 11 | 5 / 4 |
| Одно чтение панели скорости | от 77 | 7 |
| Просмотр страницы, опрос, маячок | 5–11 | 0 |

Бесплатный тариф — 500 тысяч команд в месяц. Команды сверх нормы возвращают ошибку, и тогда общий limiter отказывает всем: во входе, записи и чате. По оценке (не замеру) прежней нормы хватило бы на 9 тысяч просмотров страниц в месяц. Теперь её тратят только действия: 1–2 тысячи команд в день на загруженный салон, то есть нормы хватит примерно на десять таких салонов. До запуска хранилище переводится на оплату по расходу: 0,20 $ за 100 тысяч команд ([OWNER_ACTIONS](docs/OWNER_ACTIONS.md), строка 37).

Чтобы расход не вырос незаметно: чтению — `read` или `publicRead`, несколько бюджетов одного запроса — одним `EVAL`. Сколько команд стоят скрипты, проверяют [прогон limiter](scripts/test-rate-limit-isolated.mjs) и [прогон замеров](scripts/test-performance-metrics-isolated.mjs) в CI: подорожавший скрипт их не пройдёт.

Числа — начальная настройка, не измеренная ёмкость. При жалобах на 429 из мобильной сети смотреть, какой бюджет исчерпан (`X-RateLimit-Limit` ответа — бюджет сессии или адреса).

## Доверенный ingress обязателен для IP limits в production

`RATE_LIMIT_TRUSTED_IP_HEADER` должен явно выбирать один из: `x-forwarded-for`, `x-real-ip`, `cf-connecting-ip`, `x-vercel-forwarded-for`. Принимается только один валидный IPv4/IPv6; произвольная цепочка адресов не разбирается по первому элементу. При отсутствующей/неизвестной policy или некорректном адресе production IP-limit возвращает 503 до Redis и handler.

**Имя переменной не делает заголовок доверенным.** Оператор должен подтвердить, что единственный допустимый ingress удаляет/перезаписывает клиентское значение, и прямой доступ к приложению в обход него закрыт. До этой проверки production readiness лимитера остаётся открытой. Значения секретов и ingress policy кодовые изменения не устанавливают.

В non-production без policy используется общий `development-local` identifier; поддельные forwarding headers также не считаются trusted IP. Для точных synthetic tests задаётся явная test policy.

`getRateLimitIdentifier` сохранён отдельно как compatibility helper для mobile auth attempt fingerprints (старый порядок forwarded/real/cloudflare/unknown). Он больше не выбирает идентификатор limiter. Его результат не доказывает принадлежность IP; смена схемы fingerprint требует отдельного согласованного auth protocol изменения.

## Redis, атомарность и отказ

Для общего хранилища нужны `UPSTASH_REDIS_REST_URL` и `UPSTASH_REDIS_REST_TOKEN`. Установленный SDK указан в [web package.json](apps/web/package.json). Один `EVAL` проверяет все budgets запроса: `SET … PX … NX` создаёт счётчик сразу со сроком, в идущем окне — `INCR`; срок окна (`PTTL`) спрашивается только при отказе, а до него `X-RateLimit-Reset` означает «не позже чем через целое окно». Отказанный запрос ничего не тратит: его счётчики возвращаются назад. Счётчик без срока получает его при первом отказе, действующее окно не продлевается. Counters разных scopes используют разные namespaces.

Отказ сервер помнит до конца окна и до этого времени хранилище больше не спрашивает: вернуть бюджет раньше ничто не может, а сбившаяся страница или бот тратили бы команды, за которые платят все. Недоступность хранилища не запоминается.

SDK retries и auto-pipelining отключены, telemetry SDK отключена; deadline — 1000 ms с AbortController и отдельным ограничением ожидания. Ошибка конфигурации/SDK/Redis, timeout или некорректный ответ дают 503 до handler. **Общий limiter в production никогда не переключается на process-local memory** (просмотр, опросы и маячки считаются в памяти намеренно, см. выше). Настроенный, но неработающий Redis также не подменяется памятью в development.

Вместо Redis Map используется только в non-production без обеих Redis variables. Она ограничена 10 000 ключей; при заполнении удаляются истёкшие записи, активные не вытесняются ради нового ключа. Если места нет — 503 (чтения со счётом в памяти в этом случае проходят). Состояние локально процессу и не предназначено для production, многопроцессной ёмкости или сохранения лимитов после restart.

Контракт SDK сверялся по установленным types и первичным источникам: [EVAL](https://upstash.com/docs/redis/sdks/ts/commands/scripts/eval), [timeout](https://upstash.com/docs/redis/sdks/ts/advanced), [retries](https://upstash.com/docs/redis/sdks/ts/retries). Это проверка API SDK, а не запрос к живому Upstash.

## Лимиты по проверенной идентичности (security package 1, 1 декабря 2026)

[rateLimitShared](apps/web/src/lib/rateLimitShared.ts) ведёт счётчики не по IP, а по идентичности, которую проверил сервер (нормализованный телефон, user id, весь сервис): тот же Upstash, тот же deadline и то же правило fail-closed (production без Redis — отказ). Идентичность хешируется в ключ `ratelimit:v2:shared:<scope>:<sha256>`. Окна фиксированные: начинаются с первого события и длятся целиком (не календарные сутки). Бюджеты одного запроса списываются атомарно: отказанный запрос ничего не тратит. Счётчик неверных кодов — отдельный Lua (`SHARED_FAILURE_SCRIPT`): при достижении лимита окно перезапускается, номер заблокирован на полные 24 часа; чтение без изменения — `SHARED_PEEK_SCRIPT`.

### WhatsApp-коды ([whatsAppOtpLimits](apps/web/src/lib/whatsAppOtpLimits.ts))

Раньше лимит на номер жил в `Map` процесса и на Vercel не работал. Теперь для `/api/auth/whatsapp/mobile/start`, `/verify` и `/api/whatsapp/send-otp` (поверх IP-лимитов маршрутов):

| Лимит | Значение | Ответ (`details.code`) |
| --- | --- | --- |
| Отправки на номер | 3 / 15 минут и 10 / 24 часа | 429 `phone_rate_limit`, `phone_daily_limit` |
| Неверные коды на номер | 15 / 24 часа, затем блок номера на 24 часа (ни отправки, ни проверки) | 429 `phone_blocked` |
| Все отправки Kelchi | 300 / 24 часа, затем отправка остановлена и ошибка в Sentry (`logError`) | 429 `global_daily_cap` |
| Привязка номера в профиле, на аккаунт | 3 / 15 минут и 10 / 24 часа | 429 `account_rate_limit`, `account_daily_limit` |
| Страны | только `WHATSAPP_OTP_ALLOWED_COUNTRY_CODES` = `['996']`, ровно 9 национальных цифр | 400 `country_not_supported` |

Limiter недоступен — 503 `service_unavailable`. Владелец добавляет страну одной константой `WHATSAPP_OTP_ALLOWED_COUNTRY_CODES` (и её длину номера в `E164_NATIONAL_DIGITS`, [shared-client](packages/shared-client/src/validation.ts)).

### Гостевые записи (SQL, не Redis)

Лимиты гостевых записей и горизонт 60 дней проверяет сама команда `create_confirmed_booking` ([20261201090000](supabase/migrations/20261201090000_guest_booking_limits.sql)) под advisory-блокировками: 2 будущие активные гостевые записи на телефон в бизнесе, 3 созданные на телефон в день, 50 созданных на бизнес в день (день — в часовом поясе бизнеса). Считаются только записи публичного гостевого пути (`bookings.source = 'guest'`); записи без клиента, внесённые самим бизнесом (ресепшен, мастер, кабинет), лимитов не расходуют и горизонтом не ограничены. Коды ответов — в [контракте quick-book-guest](docs/api/BOOKING_AND_CATALOG.md). IP-лимит `public` (10/мин) остаётся первым барьером.

### Заявки на роль и на новый бизнес

`POST /api/business-applications` и `POST /api/business-role-applications` после проверки входа списывают одним атомарным шагом общего limiter четыре счётчика ([applicationSubmissionLimits.ts](apps/web/src/lib/applicationSubmissionLimits.ts)): аккаунт — 3/час и 5/24 ч для нового бизнеса, 10/час и 20/24 ч для заявок владельца и сотрудника; адрес клиента — 30/час и 100/24 ч на оба маршрута вместе. Ответ 429 `code: rate_limited` с минутами ожидания на языке запроса; без доверенного адреса или Redis в production — 503. Правила БД (не больше открытых заявок, cooldown, блокировки) — [APPLICATION_ANTI_ABUSE_POLICY](docs/APPLICATION_ANTI_ABUSE_POLICY.md).
## Ответы и проверка

Превышение budget — 429, `error: rate_limit_exceeded`; недоступность проверки — 503, `error: service_unavailable`. Ответ содержит `retryAfter`, `Retry-After`, `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`. Более узкие headers внутреннего authenticated guard сохраняются внешней обёрткой. Наличие headers само по себе не доказывает использование Redis.

[Unit tests](apps/web/src/__tests__/lib/rateLimit.test.ts) проверяют timeout, failures, memory cap, trusted header policy, NAT scopes и wire invocation. [Finance guard tests](apps/web/src/__tests__/lib/financeRateLimitGuards.test.ts) проверяют проверенную identity и отказ до financial command. [Auth isolation tests](apps/web/src/__tests__/api/authRateLimitIsolation.test.ts) проверяют раздельные actions. [Disposable Redis runner](scripts/test-rate-limit-isolated.mjs) выполняет настоящий Lua с конкурентными запросами, orphan TTL, shared-tenant случаями и подсчётом команд в Redis 7: `--network none`, без host ports/credentials, cleanup контейнера. Команда для отдельно разрешённой локальной проверки:

```bash
node scripts/test-rate-limit-isolated.mjs
```

При неожиданном 429 проверяют route/method/scope, общий NAT, размер окна и фактические quotas. При 503 — наличие shared Redis, deadline и подтверждённый ingress. Секреты, raw IP и полные пользовательские identifiers в diagnostic report не включать. Burst реальных booking/OTP/finance handlers не является разрешённой проверкой по умолчанию; deployment/provider и нагрузочные проверки требуют своей среды и явного scope.

# Уведомления о бронировании

Статус: текущая реализация, 2026-11-25. Аудитория — разработчик и владелец эксплуатации. Проверки здесь локальные; включение worker в развёрнутой среде — отдельный шаг. Основные входы: [API](../../../../../API_DOCUMENTATION.md), [эксплуатация](../../../../../docs/OPERATIONS.md), [открытые инженерные проблемы](../../../../../docs/ENGINEERING_FINDINGS.md).

## Запись события и HTTP

[SQL outbox](../../../../../supabase/migrations/20261110090000_booking_notification_outbox.sql) добавляет ревизию бронирования и триггер: переходы `hold`/`pending_hold`, `confirmed`, `cancelled` записывают намерение уведомить в той же транзакции. Уникальность `(booking_id, booking_revision, event_type)` предотвращает повторный enqueue. [Атомарная команда бронирования](../../../../../supabase/migrations/20261110101000_atomic_booking_requests.sql) использует тот же enqueue; повтор команды не создаёт новое событие.

`POST /api/notify` проверяет пользователя и принадлежность бронирования, затем возвращает `{ "ok": true, "data": { "queued": true, "event_id": "event-uuid" } }`. Это подтверждение регистрации события, а не доставки. Несовпадение текущего статуса — 409; недоступная очередь — 503. [HTTP](../notifyHttpService.ts), [сервис](../notifyBookingService.ts).

## Подготовка и доставка

[Planner](BookingNotificationPlanner.ts) повторно использует общие [email recipients](emailRecipients.ts), [email payload](emailPayload.ts), [Telegram recipients](telegramRecipients.ts), [WhatsApp eligibility](whatsappRecipients.ts) и шаблоны сообщений. Он загружает предпочтения строго: ошибка чтения не превращается в пустой успешный список. Payload получателя, включая персонализацию и календарный файл, сохраняется один раз перед отправкой. Credentials в payload не записываются. Provider configuration проверяется при отправке: её отсутствие приводит к повтору/ошибке, а не к тихому пропуску.

Язык сообщения — `profiles.preferred_locale` каждого получателя ([тексты](notificationText.ts), словарь `serverNotifications`, FE-10): клиент, мастер и владелец получают письмо, Telegram и WhatsApp каждый на своём языке, включая тему письма, приветствие, статус, формат даты и название услуги (`name_ky`/`name_en` с откатом на `name_ru`). `NULL`, гости и адреса `email_notify_to` получают русский. Общий адрес, чат или номер получает язык первого по порядку получателя. Язык сохраняет [`POST /api/profile/locale`](../../../../../docs/api/BOOKING_AND_CATALOG.md#post-apiprofilelocale).

Клиентские Telegram/WhatsApp требуют verified binding; служебные staff/owner сохраняют существующую политику привязки. Явные настройки каналов учитываются. Одинаковые email, chat ID и WhatsApp-номер получают одно сообщение в пределах события. Максимум — 200 получателей; превышение является ошибкой подготовки.

Время сообщения берётся из `businesses.tz` с проверкой IANA; переходы DST учитываются при форматировании каждой даты. Только `NULL` разрешает использовать `getTimezone()` из конфигурации. Пустое, отсутствующее или некорректное значение останавливает подготовку с ошибкой, чтобы не отправить неверное время.

[Worker](outboxWorker.ts) выполняет волны по два события через `FOR UPDATE SKIP LOCKED`, с lease 90 секунд: максимум 100 событий за запуск и только пока остаётся рабочий бюджет 45 секунд. Новая волна требует запаса для provider deadline и подтверждений БД. [Provider deadline](outboxTransport.ts) — 8 секунд, [DB HTTP deadline](outboxStore.ts) — 5 секунд. Это границы допуска работы, а не обещание обработать 100 событий за минуту: фактическая скорость зависит от подготовки, получателей и провайдеров. Уже захваченные события исключаются из всех последующих волн этого запуска, включая retry/continue. Состав получателей и успешные receipts сохраняются между запусками. Исчерпание бюджета продолжает оставшуюся работу без расхода попытки ошибки; ошибки ограничены восемью попытками, затем событие переходит в `failed`. События старше 30 дней не отправляются.

[Миграция throughput](../../../../../supabase/migrations/20261110125000_booking_outbox_throughput.sql) возвращает claim и до 200 сохранённых получателей скалярным JSON. PostgREST row cap не обрезает массив получателей. Пустые credentials выявляются до provider fetch.

Перед каждой отправкой SQL проверяет lease token и текущую ревизию брони. Изменившееся событие помечается `obsolete`. Событие о брони, время начала которой уже наступило к моменту отправки, тоже закрывается `obsolete` с кодом `booking_in_past` без отправки (R25-15): после простоя очереди клиент не получает «запись подтверждена» о прошедшем визите. Пустой `EMAIL_FROM` выключает email: планировщик не создаёт email-доставок. Сообщение, уже принятое внешним провайдером до изменения брони, отозвать этим механизмом нельзя.

## WhatsApp: только шаблоны Meta (R25-07)

Свободный текст Meta доставляет только внутри 24-часового окна после сообщения получателя; клиент после OTP и мастер с номером из карточки такого окна не имеют, и API принимал сообщение, которое потом не доставлялось. Поэтому [planner](BookingNotificationPlanner.ts) строит для WhatsApp только `type: template` ([whatsappTemplates.ts](whatsappTemplates.ts)): имя шаблона, код языка и пять параметров body в одном порядке — `{{1}}` бизнес, `{{2}}` услуга, `{{3}}` мастер, `{{4}}` дата и время в `businesses.tz`, `{{5}}` ссылка на запись ([buildWhatsAppTemplateParameters](messageBuilders.ts)). Переносы строк и табуляции в параметрах заменяются пробелом (Meta их отклоняет).

| Событие | Переменная имени шаблона |
| --- | --- |
| `confirm` (в том числе повторное подтверждение после переноса — новая ревизия) | `WHATSAPP_BOOKING_CONFIRMED_TEMPLATE_NAME` |
| `cancel` | `WHATSAPP_BOOKING_CANCELLED_TEMPLATE_NAME` |
| `reminder_24h`, `reminder_2h` | `WHATSAPP_BOOKING_REMINDER_TEMPLATE_NAME` |
| `review_request`, `review_reminder` | `WHATSAPP_REVIEW_REQUEST_TEMPLATE_NAME` (свои четыре параметра, ниже) |
| `hold` | шаблона нет: WhatsApp не отправляется |

Пустое имя — WhatsApp этого события не планируется (один debug-лог на тип за процесс), остальные каналы работают. Язык: `WHATSAPP_BOOKING_TEMPLATE_LANG_KY` / `_EN` для получателей ky/en, если перевод одобрен; иначе `WHATSAPP_BOOKING_TEMPLATE_LANG` (по умолчанию `ru`), и параметры рендерятся на языке перевода по умолчанию. Тексты шаблонов для создания в Meta (ru/ky/en) — [OWNER_ACTIONS §6](../../../../../docs/OWNER_ACTIONS.md#шаблоны-whatsapp-для-уведомлений-о-записи-r25-07). Шаблоны заявок на роль настраиваются отдельно (ниже).

Статус-вебхук `failed` (например 131047, 131026, ошибки шаблона) по provider message id помечает отправленную доставку outbox как `failed` с кодом `whatsapp_<code>` ([parseWhatsAppDeliveryFailures](../whatsappInbox/parse.ts), RPC `record_booking_notification_provider_failures`, [20261125160000](../../../../../supabase/migrations/20261125160000_booking_reminders.sql)). Статус события не меняется: номер мастера без WhatsApp не должен держать здоровье очереди красным. Неизвестные id (OTP, ответы inbox, очищенные receipts) ничего не меняют; ошибка записи — 503, Meta повторит вебхук.

## Напоминания клиенту

За 24 часа и за 2 часа до начала визита клиент получает напоминание (`reminder_24h`, `reminder_2h`) по тем же каналам, что и подтверждение: email (если задан `EMAIL_FROM` и `notify_email` не выключен), Telegram (привязан и подтверждён), WhatsApp (подтверждённый номер, `notify_whatsapp`, шаблон напоминания настроен). Мастер, владелец и адреса `email_notify_to` напоминаний не получают; календарный файл не прикладывается. Время в тексте — по `businesses.tz`.

Worker в начале каждого запуска вызывает `enqueue_booking_reminders(200)` (только service_role, [20261125160000](../../../../../supabase/migrations/20261125160000_booking_reminders.sql)); отдельного расписания нет — напоминания идут с тем же cron `kezek_booking_notifications` (каждые 2 минуты) и только при включённом worker. Функция идемпотентно (уникальность `(booking, revision, type)`) добавляет событие для брони со статусом `confirmed`, начало которой не дальше срока напоминания (24 ч / 2 ч) и дальше минимального запаса (2 ч / 15 мин). Напоминание не создаётся, если бронь создана или её подтверждение текущей ревизии поставлено в очередь уже внутри срока: клиент только что получил подтверждение. Перенос меняет ревизию — старое напоминание закрывается `obsolete`, новое создаётся по правилам для новой ревизии. При отправке worker повторно проверяет ревизию, статус `confirmed`, что визит не начался и что запас не исчерпан (`reminder_window_passed`). Ошибка постановки напоминаний пишется в лог, увеличивает `errors` запуска, но не останавливает отправку остальных событий; ответ cron содержит `reminders` — сколько добавлено.

## Просьба об отзыве после визита

Решение владельца 4 декабря 2026, продуктовое описание — [REVIEW_REQUESTS](../../../../../docs/REVIEW_REQUESTS.md). Когда бронь становится `paid` («Выполнено»), триггер `bookings_enqueue_review_request` ([20261212090100](../../../../../supabase/migrations/20261212090100_review_requests.sql)) кладёт событие `review_request` текущей ревизии с `available_at` = max(сейчас, `end_at`) + 2 ч, перенесённым из тихих часов 22:00–09:00 по `businesses.tz` на 10:00. Одна просьба на бронь (любая ревизия); сбой проверки — warning, отметку визита он не ломает. Worker в каждом запуске после напоминаний вызывает `enqueue_review_reminders(200)`: одно `review_reminder` через 24 ч (окно до 72 ч) после отправленной просьбы, если отзыва нет; там же удаляются ссылки, просроченные больше 30 дней. Ответ cron содержит `reviewReminders`.

Перед подготовкой worker спрашивает `review_request_skip_reason(booking, type)`; причина закрывает событие `obsolete` с этим кодом в `last_error_code`: `booking_removed`, `booking_not_paid`, `visit_not_started`, `review_exists`, `business_disabled` (`businesses.review_requests_enabled`), `no_recipient`, `client_opted_out`, `team_member` (владелец, мастер, owner/admin/manager/staff бизнеса; для гостя — телефон команды), `recent_request` (этому клиенту — аккаунту или телефону гостя — этот бизнес уже отправил просьбу за 7 дней), `request_not_sent` (напоминание без отправленной просьбы). Перенос или отмена после `paid` меняет ревизию — событие устаревает как любое событие брони. Проверка `booking_in_past` к этим событиям не применяется.

[reviewRequestPlanner](reviewRequestPlanner.ts) выбирает один канал клиента: push на все устройства → иначе Telegram (привязан, подтверждён, уведомления включены) → иначе WhatsApp-шаблон, если задан `WHATSAPP_REVIEW_REQUEST_TEMPLATE_NAME` и лимит бизнеса не исчерпан (аккаунт — подтверждённый номер; гость — телефон из записи) → иначе письмо на подтверждённые адреса (`EMAIL_FROM`, `notify_email`). Набранный при записи e-mail не используется. Только после выбора канала сервер создаёт ссылку: 32 случайных байта base64url, в БД — SHA-256 (`issue_review_request_token`, 14 дней, не больше 5 на бронь); сбой записи — ошибка подготовки, worker повторит. Канала нет — событие `obsolete` с `no_channel`, ссылка не создаётся. Тексты — `server.notifications.reviewRequest*` (ru/ky/en, язык клиента; гость — ru): «Как вам {услуга} у мастера {мастер}? Оцените визит в {салон}» и ссылка `/r/<token>`. Push: `data: { type: 'review_request', bookingId, token }` (и для напоминания) — приложение открывает свой экран отзыва и вызывает [`/api/review-requests/*`](../../../../../docs/api/CLIENT_AND_AUTH_FLOWS.md#просьба-об-отзыве-после-визита). WhatsApp: шаблон из [REVIEW_REQUESTS](../../../../../docs/REVIEW_REQUESTS.md#шаблон-whatsapp-создаёт-владелец-kezek-в-meta), параметры `{{1}}` услуга, `{{2}}` мастер, `{{3}}` салон, `{{4}}` ссылка.

## Push в мобильном приложении

Канал `push` ([20261125170000](../../../../../supabase/migrations/20261125170000_push_tokens.sql)) — Expo Push API (`https://exp.host/--/api/v2/push/send`). Получатели:

| Событие | Клиент | Мастер со связанным аккаунтом (`staff.user_id`) | Владелец и управляющие бизнеса |
| --- | --- | --- | --- |
| `confirm`, `cancel` | да | да | да |
| `reminder_24h`, `reminder_2h` | да | нет | нет |
| `review_request`, `review_reminder` | да (первый канал, см. выше) | нет | нет |
| `hold` | нет | нет | нет |

Владелец и управляющие (O2, 26 ноября 2026) — `businesses.owner_id` и аккаунты с ролью owner, admin или manager этого бизнеса в `user_roles` ([listManagerPushRecipients](managerPushRecipients.ts), правило [businessManagerAccess](../businessManagerAccess.ts)); каждый получает текст на своём `preferred_locale`, нажатие открывает запись (читатель `manager`). Ошибка чтения ролей или профилей — ошибка подготовки, как у токенов. Адреса `email_notify_to` push не получают. Флага `notify_push` в профиле нет: согласие — зарегистрированный токен. Его создаёт и удаляет переключатель «Push-уведомления» в профиле приложения ([pushNotifications.ts](../../../../mobile/src/lib/pushNotifications.ts); разрешение ОС запрашивается только оттуда) через [`POST`/`DELETE /api/mobile/push-tokens`](../../../../../docs/api/CLIENT_AND_AUTH_FLOWS.md#post-apimobilepush-tokens). Кнопка выхода удаляет токен на сервере (ожидание не дольше 3 с), завершение сессии без кнопки — только локальную запись; вход другого аккаунта на том же устройстве переносит токен на него (токен уникален). У аккаунта не больше 10 устройств: регистрация одиннадцатого удаляет давнее.

Planner ([BookingNotificationPlanner](BookingNotificationPlanner.ts)) читает токены строго ([pushTokens.ts](../pushTokens.ts): ошибка чтения — ошибка подготовки) и создаёт одну доставку на устройство: `{ to, title, body, data: { bookingId, type }, sound, priority, channelId: 'default' }`. Текст — [buildPushMessage](messageBuilders.ts): заголовок события и «бизнес · услуга · мастер · время» на языке получателя (`preferred_locale`), время по `businesses.tz`. Устройство, общее для нескольких получателей (запись к себе, мастер-управляющий), получает одно сообщение. Нажатие открывает `kezek://booking/<bookingId>`.

[Transport](outboxTransport.ts) отправляет список из одного сообщения; `EXPO_ACCESS_TOKEN` (необязателен, нужен только при enhanced push security в проекте Expo) идёт как Bearer. Ticket `ok` даёт provider id. Expo не дедуплицирует повтор, поэтому timeout, 5xx и ответ без ticket id — `ambiguous`; 429 и ticket `MessageRateExceeded` — повтор; прочие ошибки ticket — `failed` с кодом `push_<error>`. `DeviceNotRegistered` удаляет токен (после provider deadline, ошибка удаления только пишется в лог) и помечает доставку `failed` с кодом `push_device_not_registered`, но событие этим не становится `failed` ([RECIPIENT_GONE_CODES](outboxTypes.ts)): удалённое приложение — не сбой очереди. Push receipts (второй шаг Expo) не опрашиваются: `DeviceNotRegistered` из receipt удалит токен только при следующей отправке. Токен в логах маскируется ([maskPushToken](../pushTokens.ts)); в payload доставки он хранится, как адрес email или номер, и очищается retention через 30 дней.

Настройка владельцем (миграция, ключ FCM V1 для Android, ключ APNs при сборке iOS, новая сборка EAS) — [OWNER_ACTIONS](../../../../../docs/OWNER_ACTIONS.md#push-уведомления-в-приложении).

Новый канал добавляется блоком в planner над теми же участниками, веткой в [outboxTransport](outboxTransport.ts) и расширением check `channel` таблицы `booking_notification_deliveries` миграцией (как push в 20261125170000).

## Неопределённый результат провайдера

Resend получает стабильный `Idempotency-Key` вместе с неизменным payload. [Официальная документация](https://resend.com/docs/dashboard/emails/idempotency-keys) гарантирует хранение ключей 24 часа; SQL прекращает неопределённые повторы через 23 часа от первой попытки. Полученный provider ID сохраняется отдельно для каждого адресата.

У используемых [Telegram Bot API](https://core.telegram.org/bots/api#sendmessage) и WhatsApp-вызова нет применённого протокола дедупликации повторного запроса. Поэтому worker сначала сохраняет начало попытки. Потерянный ответ, timeout или потеря записи receipt после успешной отправки означают `ambiguous`: автоматически повторно такое сообщение не отправляется. Явный отказ 429 допускает повтор с учётом `Retry-After`; остальные окончательные отказы видны как ошибки. Гарантии exactly-once для внешних Telegram/WhatsApp нет.

`failed` и `ambiguous` требуют ручной сверки владельцем эксплуатации с данными провайдера. Нельзя автоматически очищать receipts или возвращать эти доставки в очередь: провайдер мог уже принять сообщение. Обработанные получатели при ошибке другого канала не отправляются заново.

## Эксплуатация

[GET /api/cron/booking-notifications](../../app/api/cron/booking-notifications/route.ts) требует непустой корректный `CRON_SECRET` либо `VERCEL_CRON_SECRET` и точный bearer. Worker отключён по умолчанию; включение требует `BOOKING_NOTIFICATION_WORKER_ENABLED=true`, применённой миграции, настроенных используемых каналов и отдельно настроенного периодического вызова. Этот документ не подтверждает наличие расписания или активацию. Cron возвращает число захваченных событий, их исходы и `errors` — число событий, завершившихся `worker_incomplete` из-за неожиданной ошибки (причина пишется в лог/Sentry с id события). При `errors > 0` ответ 503 с `ok: false`, и запуск записывается в cron tracking как неуспешный; 503 без счётчиков означает сбой всего запуска.

Service role имеет чтение outbox, но изменения выполняются только через ограниченные RPC. `booking_notification_backlog_health()` возвращает скалярный JSON без PII: `pending`, `due`, `processing`, `failed`, `ambiguous`, `oldest_due_age_seconds`. Это количества событий; `failed` — события, перешедшие в `failed` за последние 24 часа, `ambiguous` — активные или завершённые за 24 часа события с неопределённым получателем ([20261125120000](../../../../../supabase/migrations/20261125120000_booking_outbox_health_window.sql), R25-14): старые единичные ошибки не держат проверку красной. `ambiguous` означает хотя бы одного неопределённого получателя и может пересекаться с `failed`. `due` включает готовые pending и processing с истёкшим lease, до восьмой попытки и моложе 30 дней. При пустом due возраст равен нулю. Для разбора доступны `last_error_code` и receipts; payload нельзя выводить в общие логи/алерты.

`prune_booking_notifications` ограниченно удаляет payload/recipient receipts через 30 дней с подготовки или завершения события; активный lease не очищается. Запись события остаётся как минимальный маркер дедупликации без адресов и содержимого сообщения, поэтому повторный enqueue после очистки не отправляет сообщение заново. Очистку вызывают worker и ежедневный data-retention cron независимо от флага отправки; оператор должен обеспечить выполнение расписания и следить за backlog очистки.

## Смена и заявки на роль

Эти уведомления отправляются напрямую, без outbox, и тоже идут на `profiles.preferred_locale` каждого получателя (тексты в том же словаре `serverNotifications`, `NULL` и неизвестное значение — русский):

- [Письмо о закрытии смены](shiftNotifications.ts) — только email, сотруднику и владельцу, каждому на своём языке. Язык обоих читается одним запросом `profiles` ([`readNotificationLocales`](shiftNotifications.ts)); сбой чтения даёт русский, а не потерю письма. Дата смены для ky — через [`kyDateFormat`](../kyDateFormat.ts), для en — «20 Nov 2026»; суммы — в стиле `finance.money`.
- [Заявки и приглашения](../businessRoleApplicationNotificationService.ts) — заявитель, владелец, каждый супер-админ и приглашённый получают email и Telegram на своём языке. WhatsApp здесь — одобренный шаблон Meta на языке `WHATSAPP_APPLICATION_TEMPLATE_LANGUAGE`: он не переводится. У приглашения WhatsApp нет.

На русском остаются письмо с временным паролем (аккаунт создан тем же запросом и языка не имеет), SMS и ответы ботов.

## Локальные проверки

[Изолированный SQL runner](../../../../../scripts/test-booking-notification-outbox-isolated.cjs) проверяет конкурентный claim, lease fencing, частичные receipts, immutable preparation, неопределённые исходы, ограниченные повторы, ревизию, retention, постановку напоминаний (границы окна, идемпотентность, отмена и перенос), отметку WhatsApp-статуса `failed`, канал `push`, закрытость `push_tokens` для клиентских ролей и ACL. [Booking runner](../../../../../scripts/test-booking-requests-isolated.cjs) проверяет общий rollback брони и outbox. Они используют отдельные disposable PostgreSQL-контейнеры без сети/портов/томов, синтетические записи и реальную SQL-миграцию.

Unit tests заменяют все provider-вызовы mocks. Эти проверки не подтверждают доставку в реальный почтовый ящик/чат, права реального provider account или работоспособность расписания в развёрнутой среде.

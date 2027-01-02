# API: клиентские сценарии и дополнительные способы входа

Статус: reference. Владелец: engineering. Статическая сверка: **2026-11-01**. Runtime с реальными внешними сервисами: **NOT_RUN**.

Справочник покрывает 42 пары METHOD/path из текущего [каталога routes](ROUTE_CATALOG.md): дополнительные auth flows, мобильный каталог и брони, вкладку «Бизнес» приложения, запрос удаления аккаунта, email preferences, публичный поиск и прокси Supabase `/sb/*`. Методы сверены по exports `route.ts` / `route.tsx`, HTTP adapters и services. Описанные запросы при этой работе не исполнялись; конфигурация среды, фактические права БД, доставка сообщений и применение миграций не проверялись.

Связанные документы: [общий API-вход](../../API_DOCUMENTATION.md), [основные auth/integration endpoints](AUTH_AND_INTEGRATIONS.md), [бронирования и каталог](BOOKING_AND_CATALOG.md), [индекс документации](../README.md), [engineering findings](../ENGINEERING_FINDINGS.md). Этот справочник не изменяет WEB acceptance и не возобновляет закрытую кампанию.

## Обозначения и границы

`S(value)` означает HTTP 200 с `{ ok: true, data: value }`. `E(status, code)` — ошибку с `{ ok: false, error: code, message?, details? }`. Это краткие формы описания типов, а не JSON для отправки. Корневые поля, redirects и нестандартные ошибки оговорены отдельно. Источник общего mapper — [apiErrorHandler.ts](../../apps/web/src/lib/apiErrorHandler.ts): он классифицирует исключения по тексту, поэтому ошибочный JSON не везде даёт 400. У routes без общей обёртки нельзя обещать JSON-envelope для необработанного исключения.

Cookie session означает серверный Supabase client из [supabaseHelpers.ts](../../apps/web/src/lib/supabaseHelpers.ts). Bearer поддерживается явно в mobile booking handlers через [mobileBookingAuthService.ts](../../apps/web/src/lib/mobileBookingAuthService.ts). Management context и его неоднородные auth-ошибки описаны в [общих правилах booking/catalog](BOOKING_AND_CATALOG.md).

Limiter: `public/shared` = 10 / 60 секунд, `publicRead` = 300 / 60 секунд (анонимное чтение каталога), `read` = 30 / 60 секунд (чтения вошедшего человека), `normal/shared` = 30 / 60 секунд, `auth/route` = 5 / 15 минут с отдельным prefix пути. `publicRead` и `read` сервер считает у себя в памяти. `read`, `normal` и `critical` для запроса с сессией (Bearer или cookie Supabase) считаются на сессию, адресный backstop ×20 (пакет 3B, [RATE_LIMITING](../../RATE_LIMITING.md)). Shared использует общий IP-key с другими непредфиксированными routes; это не независимая квота endpoint. Остальные квоты приведены явно. [Rate limiter](../../apps/web/src/lib/rateLimit.ts) возвращает 429 `rate_limit_exceeded`, `retryAfter`, `Retry-After` и `X-RateLimit-*`, поддерживает Redis и память процесса. Нет wrapper означает только отсутствие этой обёртки в рассмотренной цепочке; внешние ограничения неизвестны.

`OPEN static risk` означает конкретное наблюдение в исходниках, не воспроизведённый runtime-инцидент. Оно не устранено этой документационной работой. Особенно нельзя считать передачу credentials или exchange-code доказательством безопасной привязки к инициатору.

## Управление способами входа и OAuth

<!-- api-contract: POST /api/auth/connections/unlink -->
### POST `/api/auth/connections/unlink`

Источники: [route](../../apps/web/src/app/api/auth/connections/unlink/route.ts) → [socialIdentityUnlinkService.ts](../../apps/web/src/lib/socialIdentityUnlinkService.ts).

| Аспект | Контракт |
| --- | --- |
| Auth / input | Cookie session; JSON `provider` — ровно `google`, `yandex`, `telegram` или `whatsapp`. Ручная проверка, без Zod |
| Success | `S({ provider, remainingMethods: number })` |
| Errors | 401 `auth`; 400 `validation` с `details.code` = `invalid_json` / `invalid_provider`; 404 `not_found` / `identity_not_connected`; 409 `conflict` / `last_login_method`; 500 `internal` для lookup/unlink/metadata cleanup, для WhatsApp также `auth_phone_release_failed` |
| Limiter | Нет |
| Effects | Считает подключённые Google/Yandex/Telegram/WhatsApp, запрещает удалять последний из этих методов. Google отвязывается RPC `unlink_auth_identity`; другие — через profile и metadata. WhatsApp сначала освобождает номер привязки и подтверждённый Auth-телефон аккаунта (service-only RPC `release_auth_phone`: телефон, его подтверждение, ожидающая смена, phone identity и копия в metadata; API-10), иначе номер продолжал бы получать входы WhatsApp; при ошибке привязка остаётся и запрос можно повторить. Для Google/Yandex удаляется источник notification email. Операции не атомарны: `metadata_cleanup_failed` возможен после уже изменённого profile. Email/password как отдельный способ входа в этом счётчике не учитывается |

<!-- api-contract: GET /auth/callback/google -->
### GET `/auth/callback/google`

Обновлено **2026-12-31** (W-008). Источники: [route](../../apps/web/src/app/auth/callback/google/route.ts), [cookies сессии](../../apps/web/src/lib/signInClient.ts), [куда идти](../../apps/web/src/lib/signInDestination.ts), [sanitizeAuthReturnPath](../../apps/web/src/lib/authReturnUrl.ts), [email sync](../../apps/web/src/lib/userNotificationEmailService.ts).

| Аспект | Контракт |
| --- | --- |
| Auth / input | OAuth `code` в query, cookie-контекст code exchange; `next` необязателен и нормализуется в локальный путь, default `/` |
| Success | Redirect сразу на `next`, а без него — в кабинет человека (`/admin`, `/dashboard` или `/select-business`, `/administrator`, `/staff`) или на `/`. Cookies сессии (`exchangeCodeForSession`) стоят в том же ответе |
| Errors | Redirect `/auth/sign-in?error=no_code`, `oauth_config_error` или `oauth_exchange_failed`; общего JSON-handler нет. Роли не прочитались — redirect на `/` |
| Limiter | Нет |
| Effects | Обменивает OAuth code, устанавливает/удаляет cookies по ответам Supabase; единственный бизнес владельца сохраняется как выбранный. Notification emails синхронизируются после ответа, а перед ним — только если человек идёт в `/cabinet/profile` (там он ждёт новый адрес). Ошибка синхронизации логируется и не отменяет redirect. Внешняя конфигурация Google/Supabase не проверена |

<!-- api-contract: GET /api/auth/yandex/start -->
### GET `/api/auth/yandex/start`

Источники: [route](../../apps/web/src/app/api/auth/yandex/start/route.ts), [OAuth config](../../apps/web/src/lib/yandexOAuthConfig.ts), [return-path sanitizer](../../apps/web/src/lib/authReturnUrl.ts), [state service](../../apps/web/src/lib/yandexOAuthState.ts), [state storage/RPC](../../supabase/migrations/20261109100000_yandex_oauth_state.sql).

| Аспект | Контракт |
| --- | --- |
| Auth / input | Пользовательская session не нужна; query `redirect`, нормализуемый в локальный путь, default `/` |
| Success | Redirect на Yandex authorize с `response_type=code`, `client_id`, `redirect_uri`, случайным `state` |
| Errors | Нет OAuth credentials или недоступно state storage → redirect `/auth/sign-in?error=yandex_unavailable`; другие исключения без общего JSON-handler |
| Limiter | 20/15 минут на адрес (CGNAT, пакет 3B), отдельный prefix `yandex-sign-in-start` |
| Effects | Создаёт в БД hash случайного state, flow и сохраненный return path с server TTL 10 минут; raw state хранится в HttpOnly cookie. Cookies `kezek_yandex_sign_in_state` и `kezek_yandex_return_path`: SameSite=Lax, `secure` в production, maxAge 10 минут |

<!-- api-contract: POST /api/auth/yandex/link/start -->
### POST `/api/auth/yandex/link/start`

Источники: [route](../../apps/web/src/app/api/auth/yandex/link/start/route.ts), [OAuth config](../../apps/web/src/lib/yandexOAuthConfig.ts).

| Аспект | Контракт |
| --- | --- |
| Auth / input | Cookie session; тело не используется |
| Success | HTTP 200, корневые `{ ok: true, authUrl: string }`, без `data` |
| Errors | 401 `auth`; отсутствие credentials — 503 `config`; ошибка сохранения state — 503 `service_unavailable`; другие исключения не унифицированы |
| Limiter | 5/15 минут на сессию, адресный backstop ×20 (`perSession`, пакет 3B), отдельный prefix `yandex-link-start` |
| Effects | Создаёт state record с flow `link` и текущим user_id; cookie `kezek_yandex_link_state` на 10 минут, HttpOnly/SameSite=Lax, `secure` в production. Непосредственной привязки identity на этом шаге нет |

<!-- api-contract: GET /api/auth/yandex/callback -->
### GET `/api/auth/yandex/callback`

Источники: [route](../../apps/web/src/app/api/auth/yandex/callback/route.ts) → [HTTP](../../apps/web/src/lib/yandexAuthCallbackHttpService.ts) → [route service](../../apps/web/src/lib/yandexAuthCallbackRouteService.ts) → [OAuth service](../../apps/web/src/lib/yandexAuthCallbackService.ts).

| Аспект | Контракт |
| --- | --- |
| Auth / input | Обязательный query `state` формата 64 lowercase hex должен совпасть с browser cookie; иначе обмен `code` не начинается. Link дополнительно требует текущую session. БД атомарно потребляет неистёкший state нужного flow и user_id; повтор/просроченный/чужой state не проходит. Query `redirect` заменяется сохраненным серверным return path |
| Success | Link → redirect `/cabinet/profile?linked=yandex`. Sign-in → redirect сразу на сохранённый путь или в кабинет человека, как у Google (с 2026-12-31); cookies сессии стоят в том же ответе, токенов в адресе нет. JSON-сессия не возвращается |
| Errors | Redirect error: `session_required`, `yandex_state`, `no_code`, `yandex_unavailable`, `yandex_exchange_failed`, `yandex_profile_failed`; link errors `yandex_identity_already_linked` / `yandex_link_failed`. Ошибка state storage или неожиданный отказ callback → `yandex_unavailable`; для новой попытки после consume нужно снова начать OAuth |
| Limiter | Нет |
| Effects | После consume обращается к token/profile API Yandex; находит/создаёт пользователя и profile, связывает identity, синхронизирует email. Если email Yandex уже занят, вход присоединяется к существующему аккаунту только когда тот подтвердил этот адрес (`find_accounts_by_contact`, ARCH-03); иначе redirect на вход по email. Sign-in вызывает [verifiedIdentitySession](../../apps/web/src/lib/verifiedIdentitySession.ts): generateLink + verifyOtp без сброса существующего пароля; проверяется целевой user ID. Link не создаёт новую session. Часть profile/email/metadata ошибок только логируется. Callback очищает cookies обеих веток |

<!-- api-contract: GET /auth/callback-yandex -->
### GET `/auth/callback-yandex`

Источники: [route](../../apps/web/src/app/auth/callback-yandex/route.ts) → [HTTP](../../apps/web/src/lib/yandexAuthCallbackHttpService.ts).

Адрес, зарегистрированный у Яндекса. Серверный обработчик, а не страница: вызывает тот же код, что и `/api/auth/yandex/callback`, контракт тот же.

**Вход из приложения** (с 22 декабря 2026, аудит U3). Приложение открывает в браузере `GET /api/auth/yandex/start?app_challenge=<sha256 hex>` и хранит исходный секрет у себя. Для такой попытки сервер всегда просит Яндекс показать подтверждение (`force_confirm=yes`): чужое приложение на том же телефоне не получит вход молча. Challenge сохраняется вместе с одноразовым state, поэтому подменить его при возврате нельзя. После проверки у Яндекса сервер возвращает в приложение `kezek://auth/yandex?code=…`; сессию по этому коду выдаёт `POST /api/auth/mobile-exchange` только вместе с секретом. Любой отказ после принятого state приходит как `kezek://auth/yandex?error=<код>`, в том числе `access_denied`, `email_taken`, `yandex_failed`. Токены в ссылку не попадают. На устройстве не проверено.

Изменение 9–10 ноября 2026: [HTTP cases](../../apps/web/src/__tests__/lib/yandexAuthCallbackHttpService.test.ts), [start cases](../../apps/web/src/__tests__/api/auth/yandex-start.test.ts), [state adapter](../../apps/web/src/__tests__/lib/yandexOAuthState.test.ts) и service tests прошли изолированно. [PostgreSQL harness](../../scripts/test-mobile-auth-grants-isolated.cjs) проверил 12 параллельных consume → ровно один успех, expiry, user binding и запрет create/consume для anon/authenticated. Это disposable PostgreSQL, не deployed Supabase. Для включения нового пути нужна миграция `20261109100000_yandex_oauth_state.sql`; до её применения start/callback отказывают закрыто. Реальный вход у провайдера не проверялся.

## Telegram: браузерный вход и привязка

<!-- api-contract: POST /api/auth/telegram/web-login -->
### POST `/api/auth/telegram/web-login`

Источники: [route](../../apps/web/src/app/api/auth/telegram/web-login/route.ts) → [HTTP](../../apps/web/src/lib/telegramWebLoginHttpService.ts) → [attempt service](../../apps/web/src/lib/telegramWebLoginService.ts).

| Аспект | Контракт |
| --- | --- |
| Auth / gate | `NEXT_PUBLIC_TELEGRAM_BOT_LOGIN_ENABLED === "true"`; HTTPS public origin и точное совпадение заголовка Origin. `create` / `finish` отклоняют уже вошедшего пользователя. Это отдельный flow от Widget login |
| Input | JSON `action`: `create`, `status`, `cancel`, `finish`. Для всех кроме create нужны `token` по `[A-Za-z0-9_-]{32}` и соответствующая browser-cookie `__Host-kezek-telegram-login`; finish требует положительный safe integer `telegramId` и может передать `redirect` — страницу, на которую вернуться (чужой адрес становится `/`), и `createAccount: true` — согласие создать аккаунт для нового Telegram |
| Success | `S(...)`: create `{ token, expiresAt: ISO string, code, botDeepLink }`; status `{ status, account: null или {id,name} }`; cancel `{status:"cancelled"}`; finish `{status:"signed_in", redirect}`: куда открыть сайт дальше, как у Google (B-117), или `{status:"new_account"}`: с этим Telegram ещё не входили, сессии нет, нужен повтор с `createAccount` (W-026) |
| Errors | Нестандартный `{ok:false,message}`: 400 input; 401 browser/token; 403 Origin; 404 attempt недоступен браузеру; 409 уже вошёл/attempt closed/not linked/профиль не определён; 503 flag/config/storage/session. Limiter имеет собственный общий error envelope |
| Limiter | Create — 20 / 15 минут на адрес; status 40 / минуту (в памяти сервера) и cancel/finish 10 / минуту — на cookie этого браузера, плюс адресный backstop ×20: несколько человек за одним Wi-Fi не мешают друг другу |
| Effects | Create сохраняет hashes token/browser и 5-минутную attempt, ставит Secure HttpOnly SameSite=Strict cookie. Finish вызывает transition RPC, затем generateLink/verifyOtp и устанавливает auth cookies, очищает attempt-cookie. `generateLink` сам не отправляет email. Ошибка session после consume требует новой attempt; успешный consume не откатывается. Ответы handler имеют `Cache-Control: no-store`, `Referrer-Policy: no-referrer` |

<!-- api-contract: POST /api/auth/telegram/profile-link -->
### POST `/api/auth/telegram/profile-link`

Источники: [route](../../apps/web/src/app/api/auth/telegram/profile-link/route.ts) → [HTTP](../../apps/web/src/lib/telegramProfileLinkHttpService.ts) → [service](../../apps/web/src/lib/telegramProfileLinkService.ts).

| Аспект | Контракт |
| --- | --- |
| Auth / gate | Cookie session, точный Origin; `NEXT_PUBLIC_TELEGRAM_BOT_LINK_ENABLED === "true"` |
| Input | JSON action `create/status/cancel/finish`; кроме create — строковый token `[A-Za-z0-9_-]{32}`; finish — положительный safe integer `telegramId` |
| Success | Create `S({token,expiresAt,botDeepLink})`, TTL 5 минут; status `S({status,expiresAt,account})`, account раскрывается только при approved; cancel/finish возвращают transition `{status?}`. Cancel для expired/closed/not_found нормализуется в `{status:"cancelled"}` |
| Errors | 401 `auth`; 403 `forbidden`; 400 `validation`; status missing — 404 `not_found`; transition expired — 410 `expired`; другие transition errors — 409 с соответствующим code (`already_linked`, `already_connected`, `different_account`, `not_approved`, `closed`, `not_found`); 503 flag/config; исключения через общий mapper |
| Limiter | Отдельный **user**-key на action: create 5 / 15 минут, status 40 / минуту, cancel/finish 15 / минуту |
| Effects | Записывает attempt с owner ID/token hash; transition RPC управляет подтверждением/привязкой. Чтение status ограничено owner ID. Route добавляет `Cache-Control: no-store` и к обработанным ошибкам |

## Telegram: мобильный flow

Контракт mobile обновлён 2026-11-10. Локальные unit/integration и изолированный PostgreSQL пройдены; provider end-to-end, remote migration и mobile build runtime — **NOT_RUN**. Перед выпуском нужна [миграция bound grants](../../supabase/migrations/20261109090000_bound_mobile_session_grants.sql) и совместимый клиент; attempts старой версии без challenge отклоняются.

Все четыре route используют [featureFlags.ts](../../apps/web/src/lib/featureFlags.ts): start учитывает flag и rollout, остальные — flag. Выключенная ветка возвращает 503 `service_unavailable` до limiter. Значения окружения не проверялись. Источник состояния attempts — [telegramMobileAuthAttemptService.ts](../../apps/web/src/lib/telegramMobileAuthAttemptService.ts); состояние exchange — отдельный flow из [AUTH_AND_INTEGRATIONS](AUTH_AND_INTEGRATIONS.md), с одноразовым атомарным consume и проверкой verifier инициатора.

<!-- api-contract: POST /api/auth/telegram/mobile/start -->
### POST `/api/auth/telegram/mobile/start`

Источники: [route](../../apps/web/src/app/api/auth/telegram/mobile/start/route.ts) → [HTTP](../../apps/web/src/lib/telegramMobileStartHttpService.ts) → [service](../../apps/web/src/lib/telegramMobileStartRouteService.ts).

| Аспект | Контракт |
| --- | --- |
| Auth / input | Session не требуется. Обязателен JSON `codeChallenge`: SHA256 локального verifier, 64 lowercase hex. Необязательные строки `appName`, `device`, `region`, `platform` обрезаются до 120 символов; неверные типы игнорируются, default appName `Kelchi Mobile`. User-Agent берётся из header |
| Success | `S({nonce,botDeepLink,expiresAt})`; expiresAt — число epoch milliseconds; attempt TTL по умолчанию 5 минут |
| Errors | 400 validation для JSON/отсутствующего или неверного challenge; 503 gate; прочие ошибки через общий mapper |
| Limiter | Отдельный IP-prefix, 20 / 15 минут (было 8; CGNAT, пакет 3B) |
| Effects | Создаёт DB attempt pending с challenge/source metadata, пишет audit event. Verifier остаётся в SecureStore инициирующего приложения |

<!-- api-contract: GET /api/auth/telegram/mobile/status -->
### GET `/api/auth/telegram/mobile/status`

Источники: [route](../../apps/web/src/app/api/auth/telegram/mobile/status/route.ts) → [HTTP](../../apps/web/src/lib/telegramMobileStatusHttpService.ts) → [service](../../apps/web/src/lib/telegramMobileStatusRouteService.ts).

| Аспект | Контракт |
| --- | --- |
| Auth / input | Session не требуется; обязательный непустой query `nonce`, trim. Nonce позволяет читать статус; получение session дополнительно требует verifier инициатора при обмене grant |
| Success | `S({status,expiresAt,exchangeCode?})`; status `pending/approved/expired/failed`, внутренний `consumed` показывается как pending; expiresAt число или null. Неизвестная attempt может дать 200 со status failed, не 404 |
| Errors | 400 `validation` без nonce; 503 gate; 429 `rate_limit` от nonce-probe protection с `details.retryAfter`; общий mapper |
| Limiter | 60 / минуту на `nonce` плюс адресный backstop ×20 и [probe protection](../../apps/web/src/lib/telegramMobileNonceProbeProtection.ts); без `nonce` — 60 / минуту на адрес. Счёт в памяти сервера: приложение спрашивает раз в 2,5 секунды |
| Effects | Проверка может пометить истёкшую attempt expired; failed status увеличивает счётчик invalid nonce probes. Approved возвращает exchangeCode; сам code без verifier недостаточен для session. Nonce/code всё равно не следует писать в журналы |

Для confirm/callback применяется [telegramMobileBotRequestAuth.ts](../../apps/web/src/lib/telegramMobileBotRequestAuth.ts): заголовки `x-telegram-bot-secret`, `x-telegram-bot-timestamp` (10-значные epoch seconds), `x-telegram-bot-request-id` (8–128 букв/цифр/`_`/`-`), `x-telegram-bot-signature` (HMAC SHA-256 от `timestamp.requestId.rawBody`, допускается prefix `sha256=`). Проверяются shared secret, подпись, отклонение времени до 5 минут и повтор request ID; replay-cache хранится в памяти процесса на 10 минут. Это не гарантия единого replay-cache нескольких instances.

<!-- api-contract: POST /api/auth/telegram/mobile/confirm -->
### POST `/api/auth/telegram/mobile/confirm`

Источники: [route](../../apps/web/src/app/api/auth/telegram/mobile/confirm/route.ts) → [HTTP](../../apps/web/src/lib/telegramMobileConfirmHttpService.ts) → [service](../../apps/web/src/lib/telegramMobileConfirmRouteService.ts).

| Аспект | Контракт |
| --- | --- |
| Auth / input | Bot headers выше; JSON `nonce` (непустая строка), `telegram_id` (положительное целое), необязательные `first_name`, `last_name`, `username`, `photo_url`. JSON разбирается после проверки подписи; полной Zod-схемы нет |
| Success | `S({status:"approved",nonce,expiresAt,linkage:"existing" или "created"})`; повтор уже approved с тем же Telegram ID имеет успешную ветку |
| Errors | 400 validation; 401 auth; 404 attempt not_found; 409 conflict при replay/обработанной attempt/другом Telegram ID; 410 conflict expired; 429 limiter/probe; 503 gate/secret; 500 internal при подготовке login/session/exchange |
| Limiter | Отдельный IP-prefix, 20 / 15 минут, плюс nonce-probe protection |
| Effects | Атомарно потребляет pending attempt, проверяет сохранённый challenge, вызывает identity resolver и создаёт bound grant; отмечает approved либо failed. Password-reset и создание session на этом шаге удалены. Grant/session выдаётся только после отдельного обмена с verifier. Consume/identity/profile/grant не являются общей транзакцией: после промежуточного отказа может потребоваться новая попытка |

<!-- api-contract: POST /api/auth/telegram/mobile/callback -->
### POST `/api/auth/telegram/mobile/callback`

Источники: [route](../../apps/web/src/app/api/auth/telegram/mobile/callback/route.ts) → [HTTP](../../apps/web/src/lib/telegramMobileCallbackHttpService.ts) → [service](../../apps/web/src/lib/telegramMobileCallbackRouteService.ts).

| Аспект | Контракт |
| --- | --- |
| Auth / input | Те же bot headers; nonce/telegram_id/metadata как confirm плюс `decision`. После trim/lowercase approve aliases: `approve`, `approved`, `confirm`, `ok`; cancel aliases: `cancel`, `deny`, `reject`, `failed` |
| Success | `S({status:"approved" или "failed",nonce,decision:"approve" или "cancel",expiresAt,linkage?})` |
| Errors | 400 input; 401 bot auth; 404 missing attempt; 409 identity/state/replay conflict; 410 expired; 429 limiter/probe; 503 gate/config; 500 internal и общий mapper |
| Limiter | Отдельный IP-prefix, 20 / 15 минут, плюс nonce-probe protection |
| Effects | Approve делегирует confirm; cancel помечает attempt failed, проверив доступный expected Telegram ID. Пишет audit events для успешных и ошибочных решений |

## WhatsApp: вход и мобильные attempts

Эти auth routes отличаются от `/api/whatsapp/send-otp` / `verify-otp` из [основного integration-справочника](AUTH_AND_INTEGRATIONS.md). Нельзя переносить их проверки caller/OTP/session друг на друга.

<!-- api-contract: POST /api/auth/whatsapp/send-otp -->
### POST `/api/auth/whatsapp/send-otp` — протокол снят с поддержки

Источники: [route](../../apps/web/src/app/api/auth/whatsapp/send-otp/route.ts) → [HTTP](../../apps/web/src/lib/whatsAppAuthSendOtpHttpService.ts) → [общий ответ](../../apps/web/src/lib/retiredWhatsAppAuth.ts).

| Аспект | Контракт |
| --- | --- |
| Вход | Тело не читается; cookie/Bearer, phone, userId и OTP не меняют результат |
| Ответ | **410**, `{ok:false,error:"auth_protocol_retired",message}`, `Cache-Control: no-store`; 429 возможен до обработчика от auth limiter |
| Эффекты | Нет обращений к Auth, БД и провайдеру, смены пароля, выдачи credentials или сессии |
| Совместимость | Старые внешние клиенты должны перейти на актуальный start/verify/exchange с verifier; наличие таких клиентов вне checkout не проверено |

<!-- api-contract: POST /api/auth/whatsapp/verify-otp -->
### POST `/api/auth/whatsapp/verify-otp` — протокол снят с поддержки

Источники: [route](../../apps/web/src/app/api/auth/whatsapp/verify-otp/route.ts) → [HTTP](../../apps/web/src/lib/whatsAppAuthVerifyOtpHttpService.ts) → [общий ответ](../../apps/web/src/lib/retiredWhatsAppAuth.ts).

| Аспект | Контракт |
| --- | --- |
| Вход | Тело не читается; cookie/Bearer, phone, userId и OTP не меняют результат |
| Ответ | **410**, `{ok:false,error:"auth_protocol_retired",message}`, `Cache-Control: no-store`; 429 возможен до обработчика от auth limiter |
| Эффекты | Нет обращений к Auth, БД и провайдеру, смены пароля, выдачи credentials или сессии |
| Совместимость | Старые внешние клиенты должны перейти на актуальный start/verify/exchange с verifier; наличие таких клиентов вне checkout не проверено |

<!-- api-contract: POST /api/auth/whatsapp/create-session -->
### POST `/api/auth/whatsapp/create-session` — протокол снят с поддержки

Источники: [route](../../apps/web/src/app/api/auth/whatsapp/create-session/route.ts) → [HTTP](../../apps/web/src/lib/whatsAppCreateSessionHttpService.ts) → [общий ответ](../../apps/web/src/lib/retiredWhatsAppAuth.ts).

| Аспект | Контракт |
| --- | --- |
| Вход | Тело не читается; cookie/Bearer, phone, userId и OTP не меняют результат |
| Ответ | **410**, `{ok:false,error:"auth_protocol_retired",message}`, `Cache-Control: no-store`; 429 возможен до обработчика от auth limiter |
| Эффекты | Нет обращений к Auth, БД и провайдеру, смены пароля, выдачи credentials или сессии |
| Совместимость | Старые внешние клиенты должны перейти на актуальный start/verify/exchange с verifier; наличие таких клиентов вне checkout не проверено |

Для mobile start/verify действуют [feature flags](../../apps/web/src/lib/featureFlags.ts), [лимиты кодов](../../apps/web/src/lib/whatsAppOtpLimits.ts) в общем Upstash limiter (с 1 декабря 2026, security package 1; см. [RATE_LIMITING](../../RATE_LIMITING.md)) и опциональная [идемпотентность](../../apps/web/src/lib/whatsAppMobileAuthIdempotency.ts): `x-client-timestamp`, если присутствует, — epoch milliseconds с окном ±5 минут; `x-idempotency-key` позволяет повторно получить успешный результат из памяти процесса на 5 минут. Это не распределённый durable idempotency store. Повтор из cache не тратит лимиты: они списываются сервисом start перед записью attempt и отправкой.

<!-- api-contract: POST /api/auth/whatsapp/mobile/start -->
### POST `/api/auth/whatsapp/mobile/start`

Источники: [route](../../apps/web/src/app/api/auth/whatsapp/mobile/start/route.ts) → [HTTP](../../apps/web/src/lib/whatsAppMobileStartHttpService.ts) → [service](../../apps/web/src/lib/whatsAppMobileStartRouteService.ts), [provider error mapping](../../apps/web/src/lib/whatsAppMobileProviderErrorMapping.ts).

| Аспект | Контракт |
| --- | --- |
| Auth / input | Session не требуется; flag + rollout. JSON `phone`, непустой, правдоподобный E.164 ([normalizePhoneE164](../../packages/shared-client/src/validation.ts)) и из разрешённой страны (`WHATSAPP_OTP_ALLOWED_COUNTRY_CODES`: только +996 и 9 цифр, иначе 400 `validation` / `details.code=country_not_supported`), и обязательный `codeChallenge` (SHA256 verifier, 64 lowercase hex); optional headers выше |
| Success | `S({attemptId,maskedDestination,expiresAt})`, expiresAt ISO string, OTP TTL 5 минут |
| Errors | 400 validation JSON/challenge/phone/country/timestamp; 429 `rate_limit` с `details.code` `phone_rate_limit` (3 / 15 мин), `phone_daily_limit` (10 / 24 ч), `phone_blocked` (15 неверных кодов, блок 24 ч), `address_daily_limit` (20 / 24 ч на адрес), `global_daily_cap` (50 кодов на весь Kelchi за 24 ч, ошибка в Sentry на 40-м коде и когда они кончились) и `Retry-After`, либо provider; 503 `service_unavailable` — limiter недоступен (fail-closed); 503 service_unavailable gate/service-role/template config; 500 internal attempt storage; provider codes: 400 template_mismatch/recipient_unavailable, 502 provider_error, 503 provider_unavailable |
| Limiter | Отдельный IP-prefix, 20 / 15 минут (было 10; CGNAT, пакет 3B); лимиты телефона, адреса и сервиса в общем limiter ([whatsAppOtpLimits](../../apps/web/src/lib/whatsAppOtpLimits.ts)), атомарно: отказанный запрос ничего не тратит |
| Effects | Генерирует OTP через crypto, сохраняет attempt и только HMAC кода (`otp_hash`; `code` больше не пишется, [20261201090100](../../supabase/migrations/20261201090100_whatsapp_otp_no_plain_code.sql)), отправляет template, пишет metrics. Язык кода — `X-Kezek-Locale` (приложение, страница входа), иначе cookie `kezek_lang`, если для него задан перевод (`WHATSAPP_OTP_TEMPLATE_LANG_RU` / `_KY` / `_EN`), иначе язык по умолчанию; непригодный в Meta перевод заменяется языком по умолчанию. При provider error пытается пометить attempt failed/consumed; успех означает завершение send-call, не доказанную доставку. Idempotency key строится из flow/входного phone/challenge/header; retry клиента сохраняет тот же challenge и verifier |

<!-- api-contract: POST /api/auth/whatsapp/mobile/verify -->
### POST `/api/auth/whatsapp/mobile/verify`

Источники: [route](../../apps/web/src/app/api/auth/whatsapp/mobile/verify/route.ts) → [HTTP](../../apps/web/src/lib/whatsAppMobileVerifyHttpService.ts) → [service](../../apps/web/src/lib/whatsAppMobileVerifyRouteService.ts).

| Аспект | Контракт |
| --- | --- |
| Auth / input | Session не требуется; flag. JSON `attemptId` непустая строка, `code` — 6 цифр после trim, необязательный `phone` должен соответствовать attempt; UUID-схемы attemptId нет. Optional headers выше |
| Success | `S({status:"approved",attemptId,exchangeCode,expiresAt,userId,linkage})`; linkage existing/created, expiresAt ISO string |
| Errors | 400 validation input/phone/invalid_code/timestamp; 404 not_found; 409 conflict already used/identity link/нет challenge/atomic consume отказал; 410 validation expired; 429 rate_limit locked (5 неверных на attempt) или `details.code=phone_blocked` (15 неверных кодов на номер за 24 ч, затем блок на 24 ч; код в это время не проверяется); 503 limiter недоступен; 503 gate; ошибки user/session/exchange могут дать 400/404/409/500 по нижнему service, общий mapper |
| Limiter | Отдельный IP-prefix, 20 / 15 минут; неверные коды — в БД на attempt и в общем limiter на номер |
| Effects | Проверяет только HMAC кода (`otp_hash`) и phone. RPC атомарно потребляет OTP с сохранённым challenge до user/profile/grant effects; второй concurrent verify не создаёт grant. Неверные попытки также считаются атомарно, максимум 5, затем lock 10 минут. Находит/создаёт user, сохраняет verified profile и выдаёт bound grant без смены password и без Auth session на этом шаге. Идентификация, profile и grant не составляют общую транзакцию; после позднего отказа нужен новый OTP. Idempotency cache key включает attemptId/code/header, но авторитет однократного consume — DB |

## Мобильный каталог и брони

<!-- api-contract: GET /api/mobile/home -->
### GET `/api/mobile/home`

Главная приложения одним ответом: страница списка, кнопки «Вид услуги» и то, что экран может обещать (28.12.2026, [как устроена главная](../design/CLIENT_DESIGN_DIRECTION.md#51-home)). Собирается из тех же запомненных ответов, что главная сайта. Свободное время приложение спрашивает отдельно: `GET /api/public/availability`, по одному запросу на страницу списка. Первую страницу без вида услуги и слов оно хранит на телефоне и при следующем запуске показывает, пока не пришёл ответ (30.12.2026, W-005). Источники: [route](../../apps/web/src/app/api/mobile/home/route.ts) → [HTTP](../../apps/web/src/lib/mobileHomeHttpService.ts) → [homeCatalog](../../apps/web/src/lib/homeCatalog.ts); `MobileHomeDto` в [homePlates](../../packages/shared-client/src/homePlates.ts).

| Аспект | Контракт |
| --- | --- |
| Auth / input | Публичный, без сессии; приложение шлёт запрос без заголовка `Authorization`. Query: `audience` (`women`/`men`; пусто или нет — без фильтра; другое — 400 `invalid_audience`), `cat` — slug вида услуги (буквы, цифры, `-`, `_`; иное не учитывается), `q` — слова поиска, обрезаются до 200 (каталог ищет по первым 100), `page` — целое 1…100, не число → 1 |
| Success | `S({total, salons, queues, kinds, facts})`. `salons` — до 20 мест страницы, по рейтингу: `{id, slug, name, address, kind: {slug, name} \| null, review_avg, review_count, logo_url, cover_url, liveQueue, branches: [{id, name, address}]}`; `queues` — id мест этой страницы, где мастер прямо сейчас берёт людей из живой очереди; `kinds` — до 12 видов услуг, у которых есть место для этой стороны, самые частые первыми, выбранный `cat` среди них всегда; `facts` — `{queueExists, free}`: есть ли место с живой очередью для клиентов и идёт ли бесплатный период запуска. `name` у видов — по-русски, другие языки подставляет `categoryName` |
| Errors | 400 `invalid_audience`; 500 — список не прочитан (пустым списком это не бывает); 429. Виды, отметки очереди и факты — дополнение: не прочитались, значит пусто или `false`, а список приходит |
| Limiter / effects | `publicRead`, 300 / мин на адрес. `Cache-Control: public, s-maxage=60, stale-while-revalidate=120`; на сервере список, виды и факты помнятся 2 минуты, очереди — минуту. Ничего не изменяет |

<!-- api-contract: GET /api/mobile/businesses -->
### GET `/api/mobile/businesses`

Код приложения с 28.12.2026 этот адрес не вызывает (главная читает `GET /api/mobile/home`); он остаётся для уже установленных сборок.

Источники: [route](../../apps/web/src/app/api/mobile/businesses/route.ts) → [HTTP](../../apps/web/src/lib/mobileBusinessesHttpService.ts) → [service](../../apps/web/src/lib/mobileBusinessesService.ts); `PublicBusinessDto` в [shared types](../../packages/shared-client/src/types.ts).

| Аспект | Контракт |
| --- | --- |
| Auth / input | Публичный anon client. Query `search`, `category`, `audience` (`women`/`men`; пусто или нет — без фильтра; другое — 400 `invalid_audience`, [AUDIENCE_SPLIT](../AUDIENCE_SPLIT.md)), `specialty` (slug специальности из `GET /api/public/specialties`; пусто — без фильтра; неизвестный — 400 `invalid_specialty`; направление C, пакет S5), `page` default 1, `limit` default 20. Не-конечные числа заменяются default; page округляется вниз и ограничен снизу 1, limit — целое 1..50. Search обрезается до 100 и экранирует `%`, `_`, `\` для ilike |
| Success | `S(PublicBusinessDto[])`: `{id,name,slug,address,phones,categories,rating_score,review_avg,review_count,logo_url,cover_url,audience}` (`review_avg` — рейтинг по отзывам 1–5, `null` при меньше трёх отзывов, тогда показывается «Новый»; `review_count` — число отзывов за 365 дней; `rating_score` всегда `null` с Ratings v2, оставлен для выпущенных версий приложения, [RATINGS_V2](../RATINGS_V2.md); `logo_url` — фото или логотип салона либо `null`, пакет 3; `cover_url` — обложка салона (публичный URL, рекомендуемо 16:9, хранится без обрезки) либо `null`, с 8 декабря 2026, показ — [CLIENT_REDESIGN_PLAN](../design/CLIENT_REDESIGN_PLAN.md) «Обложка салона»; `audience` — для кого салон: `women`/`men`/`all`); нет total/hasMore envelope |
| Audience | С `audience=X` список сужается в SQL до бизнесов с активной услугой, действующая аудитория которой `X` или `all` (RPC [`public_bookable_business_ids_for`](../../supabase/migrations/20261209090100_audience_bookable_side_service.sql): эту услугу выполняет активный мастер с графиком — то же условие, что у `business_is_bookable`; салон, который держится в каталоге только будущими записями, виден стороне записанной услуги); салон `men` не виден стороне `women`, салон `all` только с женскими услугами не виден стороне `men` |
| Specialty | С `specialty=X` остаются бизнесы с активной услугой специальности `X` в активном филиале; вместе с `audience` услуга должна подходить этой стороне (действующая аудитория услуги — её собственная у салона `all`, иначе аудитория салона). Тот же помощник сужает главную сайта (`/?specialty=X`). Сбой чтения — 500 без деталей БД |
| Errors | 400 `invalid_audience`, 400 `invalid_specialty`; 500 internal query error; общий mapper; 429 |
| Limiter / effects | `publicRead`, 300 / мин на адрес (CGNAT, пакет 3B); читает approved businesses, в которые клиент действительно может записаться (RPC [`public_bookable_business_ids`](../../supabase/migrations/20261130090000_public_bookable_businesses.sql), то же правило, что в каталоге сайта: активный филиал с часами работы и активная услуга, которую выполняет активный мастер с графиком, или будущие записи; пакет 3 онбординга, 30 ноября 2026), фильтрует search по name/address и category, сортирует name и применяет range. Сбой чтения правила — 500, а не список пустых салонов. Записи не изменяет |

<!-- api-contract: GET /api/mobile/categories -->
### GET `/api/mobile/categories`

Код приложения с 28.12.2026 этот адрес не вызывает (главная читает `GET /api/mobile/home`); он остаётся для уже установленных сборок.

Источники: [route](../../apps/web/src/app/api/mobile/categories/route.ts) → [HTTP](../../apps/web/src/lib/mobileCategoriesHttpService.ts) → [service](../../apps/web/src/lib/mobileCategoriesService.ts).

| Аспект | Контракт |
| --- | --- |
| Auth / input | Публичный anon client, без параметров |
| Success | `S({slug,name_ru}[])`: активные категории, сортировка по name_ru; пустое имя — `null` |
| Errors | 500 internal (без деталей БД); 429 |
| Limiter / effects | `publicRead`, 300 / мин на адрес (CGNAT, пакет 3B); читает `categories` с `is_active = true`. Нужен приложению, чтобы подписи категорий не зависели от прямого доступа к Supabase (сети, где `*.supabase.co` заблокирован). Записи не изменяет |

Для всех трёх mobile booking methods auth — Bearer (при наличии непустого префикса `Bearer `) либо cookie fallback. Неверный переданный Bearer не переключается на действующую cookie. Список и отмена ограничены `client_id = user.id`; детали — правилом читателя ниже (B1, 26 ноября 2026). Источники общие: [HTTP](../../apps/web/src/lib/mobileBookingsHttpService.ts), [auth resolver](../../apps/web/src/lib/mobileBookingAuthService.ts), [service](../../apps/web/src/lib/mobileBookingsService.ts), DTO в [shared types](../../packages/shared-client/src/types.ts).

<!-- api-contract: GET /api/mobile/bookings -->
### GET `/api/mobile/bookings`

Источник route: [GET](../../apps/web/src/app/api/mobile/bookings/route.ts).

| Аспект | Контракт |
| --- | --- |
| Input / output | Тело не используется. Query `limit` (целое 1..100, иначе 50) и `offset` (целое ≥ 0, иначе 0) — страница истории (B11). `S(ClientBookingListItemDto[])` плюс поле ответа `page: {offset, limit, has_more, next_offset}` (`next_offset` null на последней странице). Элемент: id/start_at/end_at/status, `walk_in: true` у места в живой очереди (у остальных поля нет; время такой записи примерное, перенести её нельзя) и nullable вложенные service(name_ru, name_ky, name_en — ky/en `null`, если не заполнены; C6), staff(full_name), branch(name/address), business(name/slug/tz). `tz` — зона бизнеса (`businesses.tz`, проверена `resolveBusinessTimeZone`; NULL/неизвестная → Asia/Bishkek), добавлена для ARCH-11; клиент без поля показывает Asia/Bishkek. Дополнительно (C11, необязательные для старых клиентов): `services` (все услуги `booking_services` по `order_index`, только если они есть), `promotion` `{title, discount_percent, final_amount}` из `promotion_applied` (title — записанное командой русское название) и, если акция ещё читается по RLS (активная), `title_ky`/`title_en` из `branch_promotions` по `promotion_id` (C6; ошибка этого чтения не ломает ответ, поля тогда отсутствуют), `package` из `subscription_applied`: `{name, final_amount}` и с 2026-12-27 `name_ky`, `name_en`, `kind` (`prepaid`|`discount_card`), `prepaid` (визит оплачен пакетом — за покрытую услугу платить не нужно), `payable_amount` (что платить в салоне: у карты = `final_amount`, у предоплаты — услуги, которые пакет не покрывает, 0 если их нет), `discount_amount`, `remaining_after`, `visits_total`, `review` `{id, rating, comment}` и `can_review` (оплачено, визит начался, отзыва нет — правило `POST /api/reviews/create`). «Записаться снова» ([REBOOK.md](../REBOOK.md)): `rebook` `{action: 'slots'\|'choose_staff'\|'business_page', preset: {branch_id, staff_id \| null, service_ids[]}}` для визитов `paid`, `null` для остальных статусов и для бизнеса без онлайн-записи. Правило то же, что в кабинете сайта и в `GET /api/mobile/rebook-candidates`: `slots` — мастер и все доступные услуги; `choose_staff` — филиал и услуги, мастера выбрать заново (`staff_id` null); `business_page` — открыть страницу бизнеса (`branch_id` null, `service_ids` пуст). Поле отсутствует у старых серверов |
| Auth / errors | Auth выше; 401 auth, 500 internal при query, 429. Ошибка чтения публичного каталога для `rebook` не ломает ответ: она уходит в Sentry, у всех визитов страницы `rebook: null` (кнопки нет) |
| Limiter / effects | `read`; читает собственные брони страницами, start_at и id descending (одна лишняя строка определяет `has_more`). Без параметров — первые 50, как раньше. Offset-пагинация: новая бронь между запросами сдвигает страницы, клиент убирает повторы по id. `rebook` считается одним пакетом на страницу (anon-клиент, каталог как у формы записи: services, branches, staff, service_staff одним запросом каждый и `online_hidden_staff_ids` по одному на бизнес страницы), без N+1 по визитам |

<!-- api-contract: GET /api/mobile/bookings/[id] -->
### GET `/api/mobile/bookings/[id]`

Источник route: [GET](../../apps/web/src/app/api/mobile/bookings/[id]/route.ts).

| Аспект | Контракт |
| --- | --- |
| Input / output | `[id]` UUID; `S(ClientBookingDetailsDto)`, поля list (включая `services`, `promotion`, `package`) + service name_ky/name_en/duration_min/price_from/price_to, business phones и tz (как в списке), branch `lat`/`lon` (карта и маршрут), `biz_id`/`branch_id`/`staff_id` (слоты переноса), `service_ids` (uuid[] услуг брони — все строки `booking_services`, иначе `service_id`; без повторов, отсортированы по строке, как ключ счётчиков `GET /api/public/availability/days` для листа переноса; поле отсутствует у старых серверов), `benefit_applied` (акция или абонемент: переносит бизнес) и `viewer_role`: `client`, `staff` или `manager`. Клиенту — `review` и `can_review`; сотруднику и владельцу — `client_name` (как на экранах сотрудника), `can_review: false`, без отзыва и без контактов клиента. `rebook` — как в списке, только клиенту; сотруднику и владельцу `null` (каталог не читается). `cancellation` — у отменённой записи клиента `{ by: "client" | "business" | "system", reason_code, reason_text }`, иначе `null`: отменена до 16 декабря 2026, не отменена, не прочиталась или читает не клиент; поля нет у старых серверов ([BOOKING_CANCELLATION](../BOOKING_CANCELLATION.md)). `move` — только клиенту подтверждённой записи, которую перенёс салон: `{ old_start_at, old_end_at, start_at, end_at, staff_changed, old_staff_name, new_staff_name, reason_code, reason_text }`; `null` — не переносили, запись снова изменилась, началась или чтение не удалось; поля нет у старых серверов и у других статусов. `day_closed` — только клиенту подтверждённой записи, которая ещё не началась: `true`, если день под ней закрыт (мастер отсутствует или филиал закрыт, «Закрыть и решить позже», [EXPLICIT_STAFF_SCHEDULES](../EXPLICIT_STAFF_SCHEDULES.md#закрыть-день-с-записями-решить-позже)); клиент видит «Салон уточняет время» вместо «Подтверждено», причина не раскрывается; ошибка чтения даёт `false`, поля нет у других зрителей и статусов. `client_note` (25.12.2026) — пожелание клиента к записи, его видят и клиент, и команда; поля нет, если клиент ничего не написал. У `services[]` есть `price_from`/`price_to`: цену визита из нескольких услуг экран складывает сам. Ошибка чтения каталога даёт `rebook: null`, ответ не ломается. Связанные объекты nullable |
| Auth / errors | Auth выше. Читают (B1): клиент брони; её собственный активный мастер (`staff.user_id`, `is_active` не false) — push о подтверждении и отмене открывает этот экран; владелец или admin бизнеса ([managerAccessToBusiness](../../apps/web/src/lib/businessManagerAccess.ts), service role). RLS уже ограничивает чтение этими же ролями; явная проверка не даёт более широкой политике расширить endpoint. Всем остальным — 404 not_found (существование не раскрывается). 401 auth, 400 validation UUID, 500 internal при ошибке query или чтения ролей, 429 |
| Limiter / effects | `read`; только чтение. Отмена (POST) по-прежнему только для `client_id = user.id` |

<!-- api-contract: POST /api/mobile/bookings/[id] -->
### POST `/api/mobile/bookings/[id]`

Источник route: [POST](../../apps/web/src/app/api/mobile/bookings/[id]/route.ts).

| Аспект | Контракт |
| --- | --- |
| Input / output | `[id]` UUID; тело не читается. Отмена возвращает `S({alreadyCancelled:boolean})`, true при ранее cancelled |
| Auth / errors | Auth выше; 401 auth, 400 UUID, 404 отсутствующая/чужая бронь, 409 financial_reversal_required/not_cancellable/booking_already_started/booking_changed, 403 forbidden при отказе RPC, 500 internal, 429 |
| Limiter / effects | `normal/shared`; checked `cancel_booking` RPC после проверки client_id. Только hold/confirmed; paid/ledger/applied benefit требуют финансового возврата. Клиент отменяет только до начала записи (`start_at > now()`, R25-10, миграция 20261125150000): после начала — `409 / booking_already_started`. Место в живой очереди — исключение: «Отменить» значит выйти из очереди и работает, пока визит не начался, даже когда расчётное время уже наступило (20261231690000). DB trigger ставит уведомление в ту же транзакцию. Прямой UPDATE удалён. Перенос — `POST /api/bookings/[id]/reschedule` с Bearer ([BOOKING_AND_CATALOG.md](BOOKING_AND_CATALOG.md)) |

<!-- api-contract: GET /api/mobile/rebook-candidates -->
### GET `/api/mobile/rebook-candidates`

Блок «Записаться снова» ([REBOOK](../REBOOK.md), 4 декабря 2026): последние различные сочетания (бизнес, мастер, услуги) из выполненных визитов клиента с готовым пресетом записи. Сайт показывает тот же блок в кабинете (считает его на сервере той же функцией), приложение — блок в кабинете и кнопка у выполненного визита ([REBOOK](../REBOOK.md), раздел «Приложение»). Источники: [route](../../apps/web/src/app/api/mobile/rebook-candidates/route.ts) → [HTTP](../../apps/web/src/lib/rebookCandidatesHttpService.ts) → [service](../../apps/web/src/lib/rebookCandidates.ts). Проверено jest-тестами (`rebookCandidates.test.ts`, `rebook-candidates.test.ts`), 4 декабря 2026; на развёрнутом окружении не выполнялось.

| Аспект | Контракт |
| --- | --- |
| Auth / input | Как у mobile bookings выше: Bearer приложения, иначе cookie сайта; неверный Bearer не переключается на cookie. Query `limit` — целое 1..10, иначе 3 |
| Success | `S({candidates})`, новые первыми. Элемент: `booking_id`, `last_visit_at` (start_at визита), `action` (`slots` / `choose_staff` / `business_page`), `business {id,slug,name,tz}`, `branch {id,name}\|null`, `staff {id,full_name}\|null` (мастер визита), `staff_available` (мастер остаётся в пресете), `services [{id,name_ru,name_ky,name_en}]` (для `slots`/`choose_staff` — ещё доступные услуги в порядке визита; для `business_page` — услуги визита), `preset {branch_id, staff_id\|null, service_ids[]}`, `web_path` (страница записи сайта с пресетом или страница бизнеса). Пустой список — `candidates: []` |
| Правило | Берутся до 50 последних визитов со статусом `paid` («Выполнено») при `client_id = user.id`; одинаковые (бизнес, мастер, набор услуг) схлопываются в самый свежий. Проверка по публичному каталогу (anon client, как форма записи): бизнес не принимает онлайн-записи (`business_is_bookable` о каждом месте; место вне каталога остаётся) — сочетание не возвращается; ни одной услуги визита не осталось активной в том же активном филиале — `business_page`; мастер уволен, скрыт от онлайн-записи лимитом тарифа (`online_hidden_staff_ids`), переведён в другой филиал или не выполняет хотя бы одну из оставшихся услуг (`service_staff`) — `choose_staff`, `staff_id = null`; иначе — `slots`. Аудитория услуг («Для кого») пресет не сужает |
| Приложение | `slots`: открыть запись с филиалом, мастером и услугами на шаге времени и найти ближайший день со свободным временем мастера (сайт смотрит 14 дней теми же функциями слотов); `choose_staff`: филиал и услуги, шаг выбора мастера с текстом «Мастер больше не принимает онлайн — выберите другого»; `business_page`: экран бизнеса. Запись создаётся обычной командой, которая всё проверяет заново |
| Errors | 401 auth; 500 internal без текста БД (чтение визитов или каталога); 429 |
| Limiter / effects | `read`; только чтение. Ничего не бронирует и не резервирует |

<!-- api-contract: POST /api/mobile/push-tokens -->
### POST `/api/mobile/push-tokens`

Источники: [route](../../apps/web/src/app/api/mobile/push-tokens/route.ts) → [HTTP](../../apps/web/src/lib/mobilePushTokensHttpService.ts) → [store](../../apps/web/src/lib/pushTokens.ts); таблица [push_tokens](../../supabase/migrations/20261125170000_push_tokens.sql). Проверено по исходному коду и unit-тестам с mock-хранилищем, 25 ноября 2026.

| Аспект | Контракт |
| --- | --- |
| Auth / input | Auth как у mobile bookings выше (Bearer, иначе cookie). JSON `{token, platform, deviceName?}`: `token` — `ExponentPushToken[...]` или `ExpoPushToken[...]` (внутри 10–180 символов `[A-Za-z0-9_-]`), `platform` — `ios`/`android`, `deviceName` — до 100 символов или null |
| Success | `S({registered:true})` |
| Errors | 401 auth; 400 validation (невалидный JSON; `details.fields` — имена полей, без значений); 500 internal при ошибке записи; 429 |
| Limiter / effects | `normal/shared`. Service role: upsert по `token` (токен другого аккаунта переходит к вызывающему), `updated_at` и сброс `last_error`; затем у пользователя остаются 10 последних по `updated_at`. Токен в ответы и логи не попадает |

<!-- api-contract: DELETE /api/mobile/push-tokens -->
### DELETE `/api/mobile/push-tokens`

Источник route: [DELETE](../../apps/web/src/app/api/mobile/push-tokens/route.ts); остальные источники — как у POST.

| Аспект | Контракт |
| --- | --- |
| Input / output | JSON `{token}` той же формы. `S({registered:false})`, в том числе если такого токена у пользователя не было |
| Auth / errors | Auth выше; 401 auth, 400 validation, 500 internal, 429 |
| Limiter / effects | `normal/shared`. Удаляет строку только с `user_id = user.id` и этим токеном; чужой токен не трогает. Приложение вызывает при выключении переключателя и перед выходом |

### Вкладка «Бизнес» приложения (O1, O3)

Сверено по исходникам и jest-тестам 26 ноября 2026 (`mobileManagerService.test.ts`, `mobileManagerHttpService.test.ts`, `businessManagerAccess.test.ts`); на развёрнутом окружении не выполнялось. Источники: [HTTP](../../apps/web/src/lib/mobileManagerHttpService.ts), [service](../../apps/web/src/lib/mobileManagerService.ts), [правило доступа](../../apps/web/src/lib/businessManagerAccess.ts). Auth — как у mobile bookings: Bearer, иначе cookie. Управляющий бизнесом — владелец (`businesses.owner_id`) либо `user_roles` с ключом owner или admin в этом бизнесе (то же правило, что `managerAccessToBusiness` и выбор бизнеса на сайте). Супер-админ здесь не роль бизнеса. Все чтения — service role и только после проверки пользователя и его доступа. Действия с записями — `POST /api/bookings/[id]/confirm`, `/cancel` и `/mark-attendance` с Bearer ([BOOKING_AND_CATALOG.md](BOOKING_AND_CATALOG.md)); настройки и финансы остаются на сайте.

<!-- api-contract: GET /api/mobile/manager/businesses -->
### GET `/api/mobile/manager/businesses`

Источник route: [GET](../../apps/web/src/app/api/mobile/manager/businesses/route.ts).

| Аспект | Контракт |
| --- | --- |
| Input / output | Без параметров. `S(ManagedBusinessDto[])`: `{id, name, slug, address, phones, tz, role}` по имени; `tz` проверен `resolveBusinessTimeZone`, `role` — `owner` (владелец или роль owner) или `admin`. Пустой массив — пользователь ничем не управляет |
| Auth / errors | 401 auth; 500 internal при ошибке чтения бизнесов или ролей (никогда не «пустой список»); 429 |
| Limiter / effects | `read`; только чтение |

<!-- api-contract: GET /api/mobile/manager/bookings -->
### GET `/api/mobile/manager/bookings`

Источник route: [GET](../../apps/web/src/app/api/mobile/manager/bookings/route.ts).

| Аспект | Контракт |
| --- | --- |
| Input / output | Query: `bizId` (UUID, обязателен), `scope` — `today` (сегодня в зоне бизнеса) или `upcoming` (после сегодняшнего дня), `limit` 1..50 (иначе 30), `offset` 0..10000 (иначе 0). `S(ManagerBookingDto[])` плюс корневые `page: {offset, limit, has_more, next_offset}` и `timezone`. Элемент: `id, status, start_at, end_at, client_name` (введённое имя, иначе `profiles.full_name` клиента), `client_phone`, `service {name_ru, name_ky, name_en}`, `staff_name`, `branch_name`, `walk_in: true` у визита из живой очереди. Отменённые не входят; порядок — `start_at`, затем `id`, по возрастанию |
| Auth / errors | 401 auth; 400 validation при неверных `bizId`/`scope`; 404 not_found — бизнеса нет; 403 forbidden — пользователь им не управляет; 500 internal при ошибке чтения; 429 |
| Limiter / effects | `read`; только чтение. Offset-пагинация: новая запись между запросами сдвигает страницы, приложение убирает повторы по id |

<!-- api-contract: POST /booking/[id]/cancel -->
### POST `/booking/[id]/cancel`

Источники: [route](../../apps/web/src/app/booking/[id]/cancel/route.ts) → [serverCancelBookingService.ts](../../apps/web/src/lib/serverCancelBookingService.ts).

| Аспект | Контракт |
| --- | --- |
| Auth / input | Cookie client; `[id]` берётся как строка без UUID-схемы. Тело не используется. Для обычной отмены нужен пользователь-владелец брони. Already-cancelled возвращается после auth/ownership; первоначальное чтение зависит от cookie-client/RLS |
| Success | Redirect обратно на `/booking/[id]`; это не JSON API cancellation response |
| Errors | 403 `{ok:false,error:"FORBIDDEN"}` для отсутствующего пользователя/брони/ownership; стабильные RPC-отказы — 403/404/409 с message, включая financial_reversal_required и booking_already_started; прочие пойманные errors — 500 `{ok:false,error:"internal",message}` с общим сообщением (текст БД/библиотеки только в логе, пакет безопасности 3B); ошибки до try не унифицированы |
| Limiter / effects | Нет limiter. Checked Cancel RPC без прямого UPDATE fallback. После изменения статуса DB trigger транзакционно записывает notification outbox; отдельный anonymous fetch `/api/notify` удалён 10 ноября. Redirect не означает доставку провайдером |

## Аккаунт и уведомления

Все методы account deletion используют [route](../../apps/web/src/app/api/account/deletion/route.ts) и [accountDeletionService.ts](../../apps/web/src/lib/accountDeletionService.ts). Cookie session обязательна, limiter отсутствует. `context()` создаётся до локального try; неожиданные ошибки создания клиента/auth могут не иметь описанного JSON-envelope.

<!-- api-contract: GET /api/account/deletion -->
### GET `/api/account/deletion`

| Аспект | Контракт |
| --- | --- |
| Input / success | Без тела/query. `S({request,blockers,eligible})`; request null или `{status,requested_at,scheduled_for}`, blocker `{code,message,count}` |
| Auth / errors | Cookie session; 401 auth, 500 internal lookup/assessment |
| Limiter / effects | Нет; читает состояние и зависимости. Blockers: super_admin, владение бизнесом, любые найденные business/global roles, staff records, будущие hold/confirmed/paid брони. Несмотря на имя `active_staff`, query считает staff без фильтра is_active |

<!-- api-contract: POST /api/account/deletion -->
### POST `/api/account/deletion`

| Аспект | Контракт |
| --- | --- |
| Input | JSON `confirmation`; значение преобразуется в string, trim/uppercase должно дать `УДАЛИТЬ`, `DELETE` или `ӨЧҮРҮҮ` |
| Success | `S({ok:true,scheduledFor: ISO string})`: внутренний ok сохраняется в data. Срок — текущее время + 7 суток |
| Auth / errors | Cookie session; 401 auth; 400 validation JSON или `details.code=confirmation_required`; 409 validation с `details.code=deletion_blocked` и blockers; 500 internal |
| Limiter / effects | Нет. Upsert pending request со snapshot preferences, выключение уведомлений, metadata account_deletion_pending/scheduled_for. **Фактического удаления Auth user/данных этот маршрут не выполняет.** Повторный допустимый POST пересчитывает срок и snapshot; идемпотентного возврата первоначальной заявки нет. Часть profile update errors не проверяется; общей транзакции нет |

<!-- api-contract: DELETE /api/account/deletion -->
### DELETE `/api/account/deletion`

| Аспект | Контракт |
| --- | --- |
| Input / success | Тело/query не используются; `S({ok:true})` |
| Auth / errors | Cookie session; 401 auth, 500 internal |
| Limiter / effects | Нет. Pending request переводится в cancelled; допустимые boolean preferences восстанавливаются из snapshot, deletion metadata очищается. Отсутствие pending request не является 404. Ошибка позднего metadata шага возможна после изменения request/preferences; некоторые profile errors игнорируются |

<!-- api-contract: GET /api/profile/notification-emails -->
### GET `/api/profile/notification-emails`

Источники: [route](../../apps/web/src/app/api/profile/notification-emails/route.ts), [sync service](../../apps/web/src/lib/userNotificationEmailService.ts), [SQL RPC](../../supabase/migrations_archive/20260723090000_user_notification_emails.sql).

| Аспект | Контракт |
| --- | --- |
| Auth / input | Cookie session; тело/query не используются |
| Success | `S(Array<{email,verified,enabled,sources:string[]}>)`; SQL `get_my_notification_emails` ограничен auth.uid; при null data возвращается [] |
| Errors | 401 `{ok:false,error:"auth"}`; 500 `{ok:false,error:"notification_email_lookup_failed"}` для RPC lookup. Ошибка sync (например, `NOTIFICATION_EMAIL_NOT_PROVEN`) записывается в лог, а список всё равно возвращается |
| Limiter / effects | Нет. **GET сначала выполняет записи** через `sync_user_notification_email` для подтверждённого account email и Google identities (не помеченных провайдером как неподтверждённые), затем читает результат; `user_metadata` не используется (ENG-81). Это не чистый read endpoint |

## Просьба об отзыве после визита

Страница `/r/<token>` из письма, Telegram, WhatsApp или push ([REVIEW_REQUESTS](../REVIEW_REQUESTS.md)) и приложение (push `data: {type:'review_request', bookingId, token}`) вызывают три анонимных маршрута. Вход — без входа в аккаунт, поэтому оставить отзыв может и гость. Токен — 43 символа base64url (32 случайных байта); он передаётся только в JSON-теле, в URL API его нет. Таблица ссылок хранит и ищет только SHA-256 токена ([reviewToken](../../apps/web/src/lib/reviewRequests/reviewToken.ts)); сама ссылка есть в подготовленном сообщении очереди, пока оно отправляется, и заменяется на `[redacted]`, когда событие закрыто; в Sentry путь `/r/<token>` маскируется. Источники: [routes](../../apps/web/src/app/api/review-requests), [HTTP](../../apps/web/src/lib/reviewRequests/reviewRequestHttpService.ts), [service](../../apps/web/src/lib/reviewRequests/reviewRequestService.ts), [SQL](../../supabase/migrations/20261212090100_review_requests.sql). Проверено jest-тестами (`review-requests.test.ts`) и изолированным SQL-набором `test-review-requests-isolated.cjs`, 4 декабря 2026; на развёрнутом окружении не выполнялось.

Общее для трёх маршрутов: строгая zod-схема (лишние поля — 400 `validation`); токен не той формы даёт `{state:"invalid"}` без обращения к БД; неизвестная, просроченная (14 дней) ссылка или ссылка на визит, который больше не «Выполнено» или ещё не начался, — тот же `{state:"invalid"}` и ничего больше. Ошибка БД — 500 `internal` без текста БД. Функции SQL исполняет только service role. Вошедший клиент по-прежнему может оставить отзыв обычным способом (из своих записей).

<!-- api-contract: POST /api/review-requests/view -->
### POST `/api/review-requests/view`

| Аспект | Контракт |
| --- | --- |
| Input | JSON `{token}` (строка до 100 символов) |
| Success | `S({state:"invalid"})` либо `S({state:"open"\|"reviewed", bookingId, startAt, endAt, timezone, businessName, branchName, staffName, service:{name_ru,name_ky,name_en}\|null})`; `reviewed` — у записи уже есть отзыв |
| Errors | 400 validation; 500 internal; 429 |
| Limiter / effects | `public`, 60 запросов в минуту на адрес. RPC `review_request_by_token`; первый просмотр отмечает `opened_at` ссылки |

<!-- api-contract: POST /api/review-requests/submit -->
### POST `/api/review-requests/submit`

| Аспект | Контракт |
| --- | --- |
| Input | JSON `{token, rating, comment?}`: `rating` — целое 1–5 (иначе `server.booking.reviewRatingInvalid`), `comment` — строка или null, обрезается по краям, после этого не больше 1000 символов (иначе `server.booking.reviewCommentTooLong` «Комментарий длиннее 1000 символов»); пустая строка — без комментария |
| Success | `S({state:"submitted"})` — отзыв записан; `S({state:"reviewed"})` — у записи уже есть отзыв (повторная отправка, другая ссылка той же записи); `S({state:"invalid"})` — ссылка недействительна или уже использована |
| Errors | 400 validation (до записи); 500 internal; 429 |
| Limiter / effects | `public`, 10 запросов в минуту на адрес. RPC `submit_review_by_token` (SECURITY DEFINER): один отзыв на запись (`on conflict (booking_id) do nothing`); автор — `client_id` записи, а для гостевой записи — `reviews.guest_phone` (E.164 телефона записи, [20261212090000](../../supabase/migrations/20261212090000_guest_reviews.sql)); ссылка помечается использованной. Публичный рейтинг (`review_count`/`review_avg`) обновляется триггерами |

<!-- api-contract: POST /api/review-requests/opt-out -->
### POST `/api/review-requests/opt-out`

| Аспект | Контракт |
| --- | --- |
| Input | JSON `{token}` |
| Success | `S({state:"opted_out"})` (повторно — то же) либо `S({state:"invalid"})` |
| Errors | 400 validation; 500 internal; 429 |
| Limiter / effects | `public`, 10 запросов в минуту на адрес. RPC `opt_out_review_requests_by_token`: «Больше не присылать» — строка `review_request_opt_outs` по аккаунту записи, а для гостя по E.164 телефону; просьбы об отзыве больше не приходят ни от одного салона |

## Живая очередь («Записаться следующим»)

Клиентская часть очереди ([WALK_IN_QUEUE](../WALK_IN_QUEUE.md) §10). Вход — cookie сайта или Bearer приложения (`resolveRequestAuthContext`), без входа 401; `origin` в SQL — `client_app` (Bearer) или `client_web` (cookie). Бизнес берётся из филиала, актор — из сессии; service-only функции `walk_in_*` проверяют всё ещё раз. Очередь выключена у всех салонов, пока владелец не включит её (`walk_in_queue_mode`); клиенты встают сами только в режиме `clients`. Ошибки очереди (`server.queue.*`, на языке запроса): 403 `walk_in_disabled`, `walk_in_blocked`, `walk_in_too_far` (`details: { distance_m, radius_m }`, расстояние округлено до 50 м), `forbidden`; 409 `walk_in_full`, `walk_in_no_time_today`, `walk_in_wait_too_long`, `walk_in_shift_not_open`, `walk_in_shift_closed`, `walk_in_service_not_performed`, `walk_in_not_working_today`, `walk_in_staff_unavailable`, `walk_in_no_staff_available`, `walk_in_already_queued`, `walk_in_request_conflict`, `walk_in_invalid_transition`, `walk_in_queue_empty`; 429 `walk_in_daily_limit` и limiter; 400 `validation`, `location_required`, `location_imprecise`, `client_phone_required`, `invalid_client_phone`; 404 `not_found`; 503 `service_unavailable` (блокировка, повторить); 500 `internal` (текст БД наружу не выходит, причина — в Sentry).

### GET `/api/queue/availability`

<!-- api-contract: GET /api/queue/availability -->

| Часть | Контракт |
| --- | --- |
| Вход | query `biz_id` (UUID); strict. Без входа: страница салона публичная, встать в очередь можно только с аккаунтом. Страница салона спрашивает только там, где режим `clients` |
| Успех | `data: { enabled, requires_shift, branches[] { branch_id, open_staff, needs_location } }`. `enabled` — салон пускает клиентов (`walk_in_queue_mode = 'clients'`); иначе `{ enabled: false, requires_shift: false, branches: [] }`. `branches` — только филиалы, где сегодня ещё есть к кому встать; `open_staff` — сколько там таких мастеров: работают сегодня, день не кончился, принимают очередь, видны онлайн, смена не закрыта, а если салон требует — открыта (`public.walk_in_masters_today`, то же правило, что у `join`). Полная очередь и долгое ожидание филиал не убирают: о них скажет `preview`. `requires_shift` — настройка салона, для установленных приложений. `needs_location` — у филиала есть координаты и у салона радиус, поэтому `join` попросит позицию. Ни клиентов, ни талонов. Блок «Живая очередь» показывается, когда в `branches` есть филиал |
| Limiter | route `publicRead` (300 в минуту на адрес) |
| Ошибки | 400 validation; 404 `not_found` (`server.queue.businessNotFound`: салона нет или он не одобрен); 500 `internal` |

### GET `/api/queue/preview`

<!-- api-contract: GET /api/queue/preview -->

| Часть | Контракт |
| --- | --- |
| Вход | query `branch_id`, ровно одно из `staff_id` или `any=1`, `service_id` (1–5 разных, параметр повторяется); strict |
| Успех | `data: { staff_id, available, reason, eta_start, position, waiting_count, booked_ahead, delay_min, own_booking, online_start, options[] }`. `reason` при `available: false`: `disabled`, `already_queued`, `blocked`, `daily_limit`, `staff_unavailable`, `not_working_today`, `shift_not_open`, `shift_closed` (мастер уже закрыл смену, [правило 11](../WALK_IN_QUEUE.md#правила)), `service_not_performed`, `full`, `no_time_today`, `wait_too_long` (тогда `eta_start` — честное время, предложить обычную запись); `options` — по мастеру для «к любому»; без имён и данных других клиентов |
| Рядом с записью | `booked_ahead` — сколько записей на время стоит раньше; `delay_min` — задержка мастера, уже учтена в `eta_start`; `own_booking` `{ id, start_at, staff_name }` — своя запись здесь позже сегодня; `online_start` — ближайшее время, на которое сегодня можно записаться на этот же визит (у выбранного мастера; для «к любому» — самое раннее, и у каждой `options[]` своё). При отказе самому клиенту (`disabled`, `already_queued`, `blocked`, `daily_limit`) этих полей нет |
| Limiter | route `read`; затем `read` на пользователя (`identifier: user.id`) |
| Ошибки | 401; 400 validation; 404 филиал не найден или закрыт; ошибки очереди |

### POST `/api/visit/claim`

<!-- api-contract: POST /api/visit/claim -->

| Часть | Контракт |
| --- | --- |
| Что | Клиент, который отсканировал QR визита у мастера и вошёл, забирает визит в свой аккаунт ([WALK_IN_QUEUE](../WALK_IN_QUEUE.md) §17). Страница `/v/<ключ>` только читает, меняет эта кнопка |
| Доступ | вход обязателен; limiter — route `normal` |
| Вход | JSON strict `{ token }` (43 символа base64url) |
| Успех | `data: { status: 'yours', own_visit, start_at, tz, business: { name, slug }, staff_name, services[] }`; повтор того же клиента отвечает так же |
| Ошибки | 400; 401; 403 `visit_own` (мастер сканирует свой же код); 404 `visit_link_old`; 409 `visit_taken`, `walk_in_already_queued` |

### POST `/api/queue/join`

<!-- api-contract: POST /api/queue/join -->

| Часть | Контракт |
| --- | --- |
| Вход | заголовок `Idempotency-Key` (UUID v4, обязателен); JSON strict `{ branch_id, staff_id \| null, service_ids (1–5 разных), client_phone? (≤32), lat?, lon?, accuracy_m? }`. `client_phone` нужен, если в аккаунте нет телефона, и сохраняется в нём, как после записи на время. Координаты нужны, если у филиала есть координаты и радиус (`walk_in_join_radius_m`); не сохраняются и не пишутся в логи |
| Успех | `data: { entry, replayed }`; `entry` — вид талона клиента: `id, status, close_reason, booking_id, biz_id, branch_id, staff_id, queue_day, start_at, end_at, eta_start, position, people_ahead, booked_ahead, fits_today, delay_min, master_free, return_until, joined_at, called_at, serving_at, closed_at, services[]{id,name_ru,name_ky,name_en,duration_min}, told_by, business{name,slug,tz}, branch{name,address}, staff{id,name}` (смысл полей плана — [у ресепшена](BUSINESS_WORKFLOWS.md#живая-очередь-ресепшен)); `told_by` — как до клиента дойдёт «подходите»: `app` (уведомление приложения), `telegram` или `none` (никак); не ждёт и не позван — `null`; повтор того же ключа тем же пользователем — тот же талон, `replayed: true`; тот же ключ другим пользователем — 409 `walk_in_request_conflict` |
| Правила | один активный талон у клиента во всём Kelchi; 3 входа в день; 2 «не подошёл» за 30 дней — 7 дней только через администратора; открытая смена мастера (`walk_in_requires_shift`, не действует без раздела «Финансы»); мастер принимает очередь; не больше `walk_in_max_waiting` ожидающих и `walk_in_max_wait_min` ожидания; запись (`bookings.source = walk_in`) ставится в самое раннее окно рабочего дня после тех, кто уже ждёт, и никогда не сдвигает записи на время; мастеру и владельцу уходит `queue_joined` (push, иначе Telegram) |
| Limiter | route `normal`; затем 5 за 10 минут на аккаунт (не на адрес) |
| Ошибки | 401; 400 без ключа, с неверным телом, без телефона (`client_phone_required`) или с неверным (`invalid_client_phone`); 404 филиал; ошибки очереди |

### GET `/api/queue/my`

<!-- api-contract: GET /api/queue/my -->

| Часть | Контракт |
| --- | --- |
| Успех | `data: { items }` — талоны клиента: активные и закрытые за последние 30 минут (экран объясняет почему), вид как у `join` |
| Limiter | route `read`, счёт в памяти сервера: открытая страница спрашивает раз в 15 секунд ([RATE_LIMITING](../../RATE_LIMITING.md)) |
| Ошибки | 401; 500/503 |

### POST `/api/queue/[id]/leave`

<!-- api-contract: POST /api/queue/[id]/leave -->

| Часть | Контракт |
| --- | --- |
| Вход | `id` талона в пути; тело не читается. Работает, пока клиент ждёт, и после вызова. То же делает «Отменить» у такой записи (`POST /api/mobile/bookings/[id]`, `POST /booking/[id]/cancel`) |
| Успех | `data: { entry, changed, moved, conflict, over_hours, finished, released }`, `entry.status = left`; запись отменяется, остальные встают ближе |
| Ошибки | 401; 404 одинаково для чужого и несуществующего талона; 409 `walk_in_invalid_transition`, если визит уже начался или талон закрыт |

### POST `/api/queue/[id]/here`

<!-- api-contract: POST /api/queue/[id]/here -->

| Часть | Контракт |
| --- | --- |
| Что | «Я у мастера»: клиент спорит с «не подошёл» или «убрали из очереди». Очередь не меняется; владелец и мастер получают сообщение, владелец видит расхождение на странице «Ресепшен» |
| Вход | `id` места в пути; тело не читается. Только место, на которое вызывали или которое сняли сегодня, не позже 60 минут (`here_until` в ответе `GET /api/queue/my`) |
| Успех | `data: { entry }` с `here_at`. Повтор отвечает тем же и никого не уведомляет второй раз |
| Ошибки | 401; 404 одинаково для чужого и несуществующего места; 409 `walk_in_invalid_transition` |

### GET `/api/queue/desk`

<!-- api-contract: GET /api/queue/desk -->

| Часть | Контракт |
| --- | --- |
| Что | Страница `/q/<код>` на телефоне того, кто стоит у планшета: какой это салон, свободен ли планшет, кто этот человек. Ничего не меняет, кроме отметки «код кто-то открыл» |
| Вход | query `code`; вход не обязателен |
| Успех | `data.status`: `old` — код старше 30 минут или это не код; `off` — планшетом не пользуются; `ready` + `business_name, business_slug, branch_name, device_name, time_zone, queue, masters, busy, asleep, person`. Без входа `person: null`, иначе `{ name, phone, team, numbers, opened, queued, booking }`: есть ли имя и номер, три числа для сотрудника (`null` — нужен следующий код), что он уже открыл, место в очереди, запись на сегодня |
| Limiter | только в памяти сервера: 600 в минуту на адрес, 40 на сессию |
| Ошибки | 429; 503 `desk_unavailable` |

### POST `/api/queue/desk`

<!-- api-contract: POST /api/queue/desk -->

| Часть | Контракт |
| --- | --- |
| Что | «Продолжить на планшете» или рабочий экран для сотрудника. Планшет открывается сам в течение пары секунд. Повтор возвращает тот же экран |
| Вход | JSON strict `{ code, as: "client", name?, phone? }` или `{ code, as: "work", number }`; `name` и `phone` сохраняются в профиле, только если их там не было |
| Успех | `data: { opened: "client" \| "work" }` |
| Limiter | route `normal`; затем 20 за 10 минут на человека |
| Ошибки | 400 `validation`, `client_name_required`, `client_phone_required`, `invalid_client_phone`; 401; 403 `desk_number` — не то число (нужен следующий код), `desk_not_team`, `forbidden`, `desk_off`, `walk_in_disabled`; 409 `desk_taken`, `desk_asleep`, `walk_in_already_queued`; 410 `desk_qr_old`; 429; 503 |

### DELETE `/api/queue/desk`

<!-- api-contract: DELETE /api/queue/desk -->

| Часть | Контракт |
| --- | --- |
| Что | «Закрыть» на телефоне: закрывает всё, что этот человек открыл на планшетах |
| Вход | тело не читается |
| Успех | `data: { closed }`; `false` — ничего не было открыто |
| Ошибки | 401; 429 |

Источники: [HTTP](../../apps/web/src/lib/walkInQueue/walkInQueueHttp.ts), [availability](../../apps/web/src/lib/walkInQueue/walkInQueueAvailability.ts), [service](../../apps/web/src/lib/walkInQueue/walkInQueueService.ts), [schemas](../../apps/web/src/lib/walkInQueue/walkInQueueSchemas.ts), [SQL](../../supabase/migrations/20261231690000_queue_real_time.sql), [телефон у планшета](../../apps/web/src/lib/reception/phoneHttp.ts), [тесты](../../apps/web/src/__tests__/lib/walkInQueue/walkInQueueHttp.test.ts), [SQL-тест](../../scripts/test-walk-in-queue-db.mjs).

## Публичное расписание, карта и поиск

<!-- api-contract: GET /api/public/work-locations -->
### GET `/api/public/work-locations`

Источники: [route](../../apps/web/src/app/api/public/work-locations/route.ts) → [locations.ts](../../apps/web/src/lib/scheduling/locations.ts), [date validator](../../apps/web/src/lib/scheduling/model.ts), [SQL read_staff_work_locations](../../supabase/migrations_archive/20260918130000_explicit_staff_schedules.sql).

| Аспект | Контракт |
| --- | --- |
| Auth / input | Без caller session; серверный service client. Query `bizId` (проверка 36 символов hex/hyphen, не полноценная UUID-схема), `from`, `to` — валидные даты; to >= from, разница не более 62 дней. Approved business обязателен, from не раньше текущей даты в timezone бизнеса (fallback Asia/Bishkek) |
| Success | Корневой `{ok:true,data:Array<{staff_id,branch_id,date_on}>,availabilityComplete:true}` из RPC `read_staff_work_locations`: рабочие дни активных сотрудников в филиале, отличающемся от их домашнего |
| Errors | 400 validation период/прошлое; 404 not_found business; query/RPC exceptions через общий mapper |
| Limiter / effects | Нет. Только чтение |

<!-- api-contract: GET /api/public/maps-config -->
### GET `/api/public/maps-config`

Источники: [route](../../apps/web/src/app/api/public/maps-config/route.ts), [mapStyle](../../packages/shared-client/src/mapStyle.ts); потребители в приложении (общий [useMapSetup](../../apps/mobile/src/lib/maps/useMapSetup.ts)) — выбор точки филиала на карте ([BranchMapPicker](../../apps/mobile/src/screens/manage/catalog/mapPicker/BranchMapPicker.tsx)) и клиентская карта салонов ([MapScreen](../../apps/mobile/src/screens/MapScreen.tsx)). Как устроена карта — [MAP](../MAP.md).

| Аспект | Контракт |
| --- | --- |
| Auth / input | Без сессии. Query `library`: версия библиотеки, под которую собрано приложение (`6.23.1`); сборки до 2 января 2027 её не называют. Сервер её пока не читает, [зачем она](../MAP.md#обновить-библиотеку) |
| Success | `{ok:true,data:{tilesUrl,libraryPath,yandexMapsApiKey}}`: откуда приложение берёт куски карты (`https`), путь к библиотеке карты на нашем сайте (`/vendor/maplibre-gl/<версия>`) и ключ Яндекса для приложений, собранных до 2 января 2027 (`string` или `null`; виден в странице их карты и ограничен разрешёнными адресами). `Cache-Control: public, max-age=3600` |
| Errors | Нет собственных |
| Limiter / effects | Нет. Без ответа приложение берёт то, с чем собрано |

<!-- api-contract: GET /api/map/places -->
### GET `/api/map/places`

Источники: [route](../../apps/web/src/app/api/map/places/route.ts) → [HTTP](../../apps/web/src/lib/mapPlacesHttpService.ts) → [поиск](../../apps/web/src/lib/mapPlaces.ts), [MapPlace](../../packages/shared-client/src/mapPlaces.ts). Потребители: отметка филиала на сайте ([BranchMapPicker](../../apps/web/src/components/map/BranchMapPicker.tsx)) и в приложении ([usePlacePicker](../../apps/mobile/src/screens/manage/catalog/mapPicker/usePlacePicker.ts)). Правила чужой службы, которая ищет, — [MAP](../MAP.md#поиск-адреса).

| Аспект | Контракт |
| --- | --- |
| Auth / input | Сессия владельца бизнеса (в том числе совладельца) либо администратора Kelchi; администратору заведения и мастеру — 403. Query `q` — слова адреса, от 3 до 200 знаков; `lat`, `lon` — куда смотрит карта, необязательны. Без `q` точка обязательна: спрашивают её адрес. Точка вне Кыргызстана (с запасом) не принимается как вопрос, а рядом со словами пропускается |
| Success | `{ok:true,data:{places:[{address,name,lat,lon,exact}]}}`, до пяти мест, лучшее первым; пусто — карта такого не знает. `exact: false` — известны только улица или район, вход отмечает человек. `name` — название места, если оно есть. Язык — по языку человека |
| Errors | 400 `validation`; 401 `auth`; 403; 429; 503 `service_unavailable` — служба не ответила или её очередь занята |
| Limiter / effects | `read`, 30 / мин на сессию, в памяти; вопрос к чужой службе занимает общую очередь: один в 1,1 секунды на весь Kelchi. На слова адреса их до двух, каждый ждёт очереди до 4,5 секунды и ответа до 6. Ответы на слова хранятся 30 дней и очереди не занимают, ответы о точке не хранятся. Данных Kelchi не читает и не меняет |

<!-- api-contract: GET /api/branches/map -->
### GET `/api/branches/map`

Источники: [route](../../apps/web/src/app/api/branches/map/route.ts) → [HTTP](../../apps/web/src/lib/branchesMapHttpService.ts) → [service и BranchMapItem](../../apps/web/src/lib/branchesMapService.ts), [общий загрузчик филиалов](../../apps/web/src/lib/branches/approvedBranches.ts). Потребители: страница сайта /map и карта салонов в приложении ([MapScreen](../../apps/mobile/src/screens/MapScreen.tsx), без query-параметров или с `audience`; категории фильтруются на устройстве). Ближайшее свободное время на карточке, в строках списка и фиолетовая точка на метках — отдельным запросом `GET /api/public/availability` (`biz` = до 20 `businessId` из этого ответа, сегодня, без Authorization; приложение — [mapAvailability](../../apps/mobile/src/screens/map/mapAvailability.ts), сайт — [mapAvailability](../../apps/web/src/app/map/mapAvailability.ts)); его сбой оставляет карту без времени.

| Аспект | Контракт |
| --- | --- |
| Auth / input | Публичный anon client; необязательные query `cityId`, `categoryId` (trim, без UUID-схемы) и `audience` (`women`/`men`: только бизнесы с услугами для этой стороны или для всех, [AUDIENCE_SPLIT](../AUDIENCE_SPLIT.md); другое значение — 400 `invalid_audience`). Только активные филиалы: параметра `onlyActive` больше нет (до 17 ноября 2026 `onlyActive=false` отдавал скрытые бизнесом филиалы) |
| Success | `S(BranchMapItem[])`: id/businessId/businessName/businessSlug/businessCoverUrl/businessLogoUrl/reviewAvg/reviewCount/branchName/address/lat/lon/categoryId/categoryName (`businessCoverUrl` — `businesses.cover_url` салона либо `null`, с 8 декабря 2026; с 9 декабря 2026, аддитивно: `businessLogoUrl` — `businesses.logo_url` либо `null`, `reviewAvg` — `businesses.review_avg` числом либо `null` (меньше трёх отзывов), `reviewCount` — `businesses.review_count`, 0 без отзывов; клиенты показывают «★ 4.8» / «Новый салон» по `publicReviewRating`, как строки главной); nullable значения определены в source type |
| Errors | 400 `invalid_audience`; 500 internal при ошибке запроса (текст ошибки БД только в серверном логе); общий mapper, 429 |
| Limiter / effects | `publicRead`, 300 / мин на адрес (CGNAT, пакет 3B); один запрос филиалов с встроенным approved business (`businesses!branches_biz_id_fkey!inner`), только бизнесы, в которые можно записаться (`biz_id` из RPC `public_bookable_business_ids`, пакет 3; сбой чтения правила — 500), city/category и координаты фильтруются в SQL, страницы читаются до пустой (не полагаясь на max_rows), предохранитель 10 000 строк пишет warning в лог. Записей нет |

<!-- api-contract: GET /api/branches/nearby -->
### GET `/api/branches/nearby`

Источники: [route](../../apps/web/src/app/api/branches/nearby/route.ts) → [HTTP](../../apps/web/src/lib/branchesNearbyHttpService.ts) → [service и BranchNearbyItem](../../apps/web/src/lib/branchesNearbyService.ts). Потребители: «Найти ближайшие» на сайте /map и «Рядом со мной» в карте салонов приложения ([MapScreen](../../apps/mobile/src/screens/MapScreen.tsx): lat, lon, limit=50, без categoryId — категории фильтруются на устройстве).

| Аспект | Контракт |
| --- | --- |
| Auth / input | Публичный anon client. Query lat [-90,90], lon [-180,180] обязательны; `limit` default 20, положительное конечное число округляется вниз/max50; `radiusKm` default20, диапазон1..200; cityId/categoryId необязательны; `audience` (`women`/`men`) — как у `/api/branches/map` |
| Success | `S(BranchNearbyItem[])`: поля map (включая businessLogoUrl/reviewAvg/reviewCount с 9 декабря 2026) + distanceKm, округлённое до 2 знаков; categoryName из публичного справочника категорий |
| Errors | 400 validation координат/limit/radius; 400 `invalid_audience`; 500 internal (текст ошибки БД только в серверном логе); 429 |
| Limiter / effects | `publicRead`, 300 / мин на адрес (CGNAT, пакет 3B); bounding box вокруг точки (консервативный по долготе, без него у полюсов/антимеридиана) применяется в SQL к активным филиалам approved businesses, в которые можно записаться (`public_bookable_business_ids`, пакет 3), вместе с city/category, затем точное расстояние, радиус, сортировка и limit в JS. Предварительного лимита до геофильтра нет (исправлено 17 ноября 2026, ENG-10). Записей нет |

<!-- api-contract: GET /api/businesses/search -->
### GET `/api/businesses/search`

Источники: [route](../../apps/web/src/app/api/businesses/search/route.ts), [нормализация и фильтр](../../apps/web/src/lib/businessSearch.ts).

| Аспект | Контракт |
| --- | --- |
| Auth / input | Нет caller auth; публичный anon client (approved businesses читаются через RLS, service role не нужен). Query `q`: управляющие символы и `*` заменяются пробелом, trim, max80, необязателен |
| Success | Корневой `{ok:true,items:Array<{id,name,slug}>}`, slug nullable; одобренные бизнесы каталога (`in_catalog`), name ascending, максимум25 |
| Errors | 500 `{ok:false,message:'Не удалось загрузить бизнесы'}`, **без error code**; текст ошибки БД только в серверном логе; 429 limiter |
| Limiter / effects | `read` (typeahead с debounce 250 мс). q передаётся в PostgREST OR ilike name/slug значением в двойных кавычках с экранированием `\` и `"`, а `%`/`_` экранируются для LIKE: синтаксис фильтра из q не исполняется (до 17 ноября 2026 q подставлялся без экранирования). Чтение, без pagination/total |

<!-- api-contract: POST /api/users/search -->
### POST `/api/users/search`

Источники: [route.tsx](../../apps/web/src/app/api/users/search/route.tsx) → [HTTP](../../apps/web/src/lib/usersSearchHttpService.ts) → [service](../../apps/web/src/lib/usersSearchService.ts); [usersSearchSchema](../../apps/web/src/lib/validation/schemas.ts). Это иной путь/метод, чем административный GET `/admin/api/users/search`.

| Аспект | Контракт |
| --- | --- |
| Auth / input | Management cookie context. Строгий JSON: обязательный trim/nonempty `q`; необязательные целые `page` default1, `perPage` default50; service ограничивает оба 1..100, а `q` обрезает до 100 символов |
| Success | Корневой `{ok:true,items,page,perPage}`, item `{id,email,phone,full_name}`; email/phone nullable. Нет data, total или hasMore |
| Errors | 400 validation JSON/schema; ошибки management context по общему mapper; ошибки поиска по контакту, чтения записей и профилей также бросаются в mapper; 429 |
| Limiter / effects | `normal/shared`. Не справочник аккаунтов платформы: целый e-mail или телефон (от 9 цифр, `0555…` = `+996555…`) находит аккаунт с таким **подтверждённым** контактом (`find_accounts_by_contact`), в том числе человека, который в этом бизнесе ни разу не был. Поэтому ответ повторяет только набранный контакт: второй — `null`, а у человека без имени стоит «Без имени», не e-mail (B-106); любой другой текст от двух символов ищется по имени, e-mail и телефону только среди тех, кто записывался в этот бизнес (последние 2000 записей). Мастера и сотрудники этого бизнеса из ответа убраны, имя берётся из профиля. Страница режется из найденного. Ничего не изменяет |

## Прокси Supabase (R25-31)

<!-- api-contract: GET /sb/[...path] -->
<!-- api-contract: HEAD /sb/[...path] -->
<!-- api-contract: POST /sb/[...path] -->
<!-- api-contract: PUT /sb/[...path] -->
<!-- api-contract: PATCH /sb/[...path] -->
<!-- api-contract: DELETE /sb/[...path] -->
<!-- api-contract: OPTIONS /sb/[...path] -->
### GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS `/sb/[...path]`

Источники: [route](../../apps/web/src/app/sb/[...path]/route.ts) → [supabaseProxy.ts](../../apps/web/src/lib/supabaseProxy.ts); клиенты — [shared supabaseProxy.ts](../../packages/shared-client/src/supabaseProxy.ts). Назначение и включение — [SUPABASE_ACCESS_OPTIONS](../SUPABASE_ACCESS_OPTIONS.md).

| Аспект | Контракт |
| --- | --- |
| Switch | Выключен по умолчанию: без серверной переменной `SUPABASE_PROXY_ENABLED=true` любой путь отвечает пустым 404 с `Cache-Control: private, no-store` и `x-kezek-sb-proxy: disabled`; наружу ничего не отправляется |
| Auth / input | Не HTTP API Kelchi, а прозрачная пересылка запросов supabase-js. `apikey` и `Authorization` клиента передаются как есть, RLS решает Supabase. Пересылаются только `accept`, `accept-profile`, `apikey`, `authorization`, `cache-control`, `content-profile`, `content-type`, `if-modified-since`, `if-none-match`, `prefer`, `range`, `user-agent`, `x-client-info`, `x-metadata`, `x-supabase-api-version`, `x-upsert`; cookies, `host`, `x-forwarded-*`, `sb-forwarded-for` отбрасываются |
| Destination | Только origin из `NEXT_PUBLIC_SUPABASE_URL` (или `SUPABASE_URL`) сервера, https (http только loopback). Только `/sb/rest/v1/*`, `/sb/auth/v1/*` (кроме `/auth/v1/admin*`), `/sb/storage/v1/*`; `..`, закодированные `/` и `\`, `;` в пути, `//` отклоняются. Запрет `admin` проверяется по раскодированному пути в нижнем регистре (`/auth/v1/ADMIN`, `%61dmin`, `admin;x` тоже 404) |
| Success | Статус, тело (поток) и белый список заголовков ответа Supabase. Redirect не следуется (`redirect: manual`). `Cache-Control: private, no-store` для всего, кроме успешного GET/HEAD публичного файла storage (`public, max-age=3600`); `CDN-Cache-Control` и `Vercel-CDN-Cache-Control: no-store` всегда. `set-cookie`, CORS, `content-encoding/length` не передаются. Каждый ответ `/sb/*`, включая собственные 404/413/429/5xx, несёт `Content-Security-Policy: default-src 'none'; sandbox` |
| Errors | 404 (выключено или путь вне списка, `{ error: "not_found" }`), 503 `proxy_misconfigured`, 413 `payload_too_large` (> 4,5 МБ), 502 `supabase_unreachable`, 504 `supabase_timeout` (30 с), 429 в формате Supabase Auth `{ code: 429, error_code: "over_request_rate_limit", msg }`. Не envelope `{ ok, error }` |
| Limiter | Только POST, путь сравнивается раскодированным, в нижнем регистре, без конечного `/`: `/auth/v1/otp`, `/verify`, `/signup`, `/recover`, `/resend`, `/magiclink` — 30 за 5 минут на клиента; `/auth/v1/token` (любой `grant_type`, включая refresh) — 300 за 5 минут на клиента. Ключ `/sb/auth/v1/<path>`. Недоступный или ненастроенный limiter запрос **не** блокирует. Остальные пути без лимита на стороне Kelchi |
| Effects | Нет своих; эффекты — у вызванного метода Supabase. В логах только метод и префикс пути, без query |

## Избранное

**Статус (10 декабря 2026): маршруты в коде за флагом `FAVORITES_ENABLED` (по умолчанию выключен), миграция `20261226090000_favorites.sql` на проде применена.** Типы ответов — [@shared-client/favorites](../../packages/shared-client/src/favorites.ts); правила — [FAVORITES](../FAVORITES.md). Источники: [routes](../../apps/web/src/app/api/me/favorites), [HTTP](../../apps/web/src/lib/favorites/favoritesHttp.ts), [service](../../apps/web/src/lib/favorites/favoritesService.ts), [mappers](../../apps/web/src/lib/favorites/favoritesMappers.ts), [SQL](../../supabase/migrations/20261226090000_favorites.sql). Проверено jest-тестами (`favoritesRoutes.test.ts`) и изолированным SQL-набором `test-favorites-db.mjs`; на развёрнутом окружении не выполнялось.

Клиент сохраняет филиалы салонов (единица избранного — филиал, не бизнес); сайт и приложение читают одну серверную таблицу. Владелец видит только число клиентов (см. [BUSINESS_WORKFLOWS](BUSINESS_WORKFLOWS.md#избранное-счётчик-для-владельца)). Избранное само ничего не рассылает.

Общее для всех маршрутов раздела:

- **Шлюз.** `FAVORITES_ENABLED === 'true'`, иначе 503 `service_unavailable` **до** auth, поэтому и анонимная проба узнаёт «выключено». Сайт и приложение скрывают сердечки и разделы по `isFavoritesUnavailable(status, code)`: 503 кроме `favorite_busy` и 404 кроме `not_found`. Анонимный 401 значит «функция включена».
- **Доступ.** Cookie сайта или Bearer приложения через `createSupabaseServerClient`; без сессии — 401 `unauthorized` (после шлюза). Клиент видит и меняет только свои строки.
- **Ответы.** Успех — `S(value)` в camelCase; каждый ответ `Cache-Control: private, no-store`; записи — limiter `normal`. Сообщения на языке запроса.
- **Лимит.** 100 филиалов на клиента (`FAVORITES_LIMIT`), считая закрытые. Повторное добавление уже сохранённого филиала идемпотентно и лимит не задевает.

| Причина | HTTP | `error` | `details` |
| --- | --- | --- | --- |
| флаг выключен | 503 | `service_unavailable` | — |
| `branchId` пути не UUID | 400 | `validation` | — |
| нет сессии | 401 | `unauthorized` | — |
| филиал не найден, закрыт или бизнес не одобрен (только добавление) | 404 | `not_found` | — |
| лимит | 409 | `favorite_limit` («В избранном уже {limit} салонов — уберите один, чтобы добавить новый.») | `{ limit }` |
| `55P03` / `40001` / `PT409` | 503 | `favorite_busy` (+ `Retry-After: 5`) | — |
| прочее | 500 | `internal` (логируется без данных) | — |

<!-- api-contract: GET /api/me/favorites -->
### GET `/api/me/favorites`

| Часть | Контракт |
| --- | --- |
| Вход | Без query |
| Успех | `S(FavoritesListResponse)` — `{ items: FavoriteItem[], limit: 100 }`; элемент `{ branchId, bizId, business: { slug, name, logoUrl, coverUrl, reviewAvg, reviewCount }, branch: { name, address, isActive }, bookable, lastVisitAt, addedAt }`. Порядок: последний визит `paid` в этом филиале (новее выше, без визита — в конце), затем дата добавления (новее выше) |
| Поведение | `bookable = false` (филиал закрыт, бизнес заблокирован или не принимает онлайн-записи) — строка остаётся, «Записаться» не показывается, убрать можно. Удалённый филиал или бизнес исчезает из списка каскадом. Чтение ничего не пишет |
| Ошибки | 503; 401; 500 |

<!-- api-contract: GET /api/me/favorites/ids -->
### GET `/api/me/favorites/ids`

| Часть | Контракт |
| --- | --- |
| Вход | Без query |
| Успех | `S(FavoriteIdsResponse)` — `{ branchIds: string[] }`; дешёвый запрос для сердечек и проба доступности функции |
| Ошибки | 503; 401; 500 |

<!-- api-contract: PUT /api/me/favorites/[branchId] -->
### PUT `/api/me/favorites/[branchId]`

| Часть | Контракт |
| --- | --- |
| Вход | `branchId` — UUID филиала; тела нет |
| Успех | `S(FavoriteToggleResponse)` — `{ favorite: true, added, count }`; `added = false`, если филиал уже был в избранном; `count` — число избранных после вызова |
| Ошибки | 503; 400 `validation`; 401; 404 `not_found`; 409 `favorite_limit` `{ limit }`; 503 `favorite_busy`; 429; 500 |

<!-- api-contract: DELETE /api/me/favorites/[branchId] -->
### DELETE `/api/me/favorites/[branchId]`

| Часть | Контракт |
| --- | --- |
| Вход | `branchId` — UUID филиала; тела нет |
| Успех | `S(FavoriteToggleResponse)` — `{ favorite: false, removed, count }`; идемпотентно (`removed = false`, если строки не было); работает и для закрытых филиалов |
| Ошибки | 503; 400 `validation`; 401; 503 `favorite_busy`; 429; 500 |

## Напоминания о повторном визите: клиент и ссылка

**Статус (10 декабря 2026): маршруты в коде за флагом `RETURN_REMINDERS_ENABLED` (по умолчанию выключен), миграции `20261226090100_return_reminders.sql` и `20261226090200_return_reminders_rpcs.sql` на проде применены.** Правила — [RETURN_REMINDERS](../RETURN_REMINDERS.md). Источники: [HTTP](../../apps/web/src/lib/returnReminders/returnRemindersHttp.ts), [service](../../apps/web/src/lib/returnReminders/returnRemindersService.ts), [mappers](../../apps/web/src/lib/returnReminders/returnRemindersMappers.ts), [SQL](../../supabase/migrations/20261226090200_return_reminders_rpcs.sql), [тесты](../../apps/web/src/__tests__/lib/returnReminders/returnRemindersRoutes.test.ts), [SQL-тесты](../../scripts/test-return-reminders-db.mjs); на развёрнутом окружении не выполнялось. Страница сайта может читать данные без HTTP через `readReturnReminderView(token)` (тот же результат; неверный токен — `{ state: 'invalid' }`). Типы — [@shared-client/returnReminders](../../packages/shared-client/src/returnReminders.ts). Настройки владельца — [BUSINESS_WORKFLOWS](BUSINESS_WORKFLOWS.md#напоминания-о-повторном-визите).

Когда после последнего выполненного визита клиента в бизнесе прошёл срок (личный ритм, срок услуги или срок бизнеса по умолчанию), клиенту в 11:00 по времени бизнеса уходит одно сообщение: push, иначе Telegram, иначе WhatsApp (шаблон marketing; пока не включён). В нём ссылка `/rr/<token>` (32 случайных байта base64url, 43 символа, хранится только SHA-256, живёт 30 дней): страница с текстом, кнопкой «Записаться» (правило [«Записаться снова»](../REBOOK.md)) и «Больше не напоминать». Push несёт `ReturnReminderPushData = { type: 'return_reminder', token, bookingId, bizId }`; старые сборки приложения открывают по `bookingId` визит.

Общее для всех маршрутов раздела:

- **Шлюз.** `RETURN_REMINDERS_ENABLED === 'true'`, иначе 503 `service_unavailable` **до** auth. UI скрывает переключатель по `isReturnRemindersUnavailable(status, code)`: 503 кроме `return_reminder_busy` и 404 кроме `not_found`.
- **Ответы.** `S(value)` в camelCase, `Cache-Control: private, no-store`. Маршруты аккаунта — limiter `normal`; маршруты по токену анонимные, limiter `public`, токен только в теле (никогда в query), в логах не появляется.
- **Ошибки.** 400 `validation`, 401 `unauthorized`, 503 `return_reminder_busy` (`55P03`/`40001`/`PT409`, `Retry-After: 5`), 503 `service_unavailable`, 500 `internal`.

<!-- api-contract: GET /api/me/return-reminders -->
### GET `/api/me/return-reminders`

| Часть | Контракт |
| --- | --- |
| Доступ | Cookie сайта или Bearer приложения; без сессии 401 |
| Успех | `S(ReturnRemindersAccount)` — `{ enabled }`: переключатель профиля «Напоминать о повторном визите» (выключен = отписка от всех бизнесов) |
| Ошибки | 503; 401; 500 |

<!-- api-contract: PUT /api/me/return-reminders -->
### PUT `/api/me/return-reminders`

| Часть | Контракт |
| --- | --- |
| Доступ | Как GET |
| Вход | JSON strict `{ enabled: boolean }` |
| Успех | `S({ enabled })`. Отдельный маршрут: `POST /api/profile/update` этот флаг не трогает (он включает пропущенные флаги по умолчанию) |
| Ошибки | 503; 400 `validation`; 401; 503 `return_reminder_busy`; 429; 500 |

<!-- api-contract: POST /api/return-reminders/view -->
### POST `/api/return-reminders/view`

| Часть | Контракт |
| --- | --- |
| Доступ | Анонимно, по токену |
| Вход | JSON strict `{ token }` — `RETURN_REMINDER_TOKEN_PATTERN` (`^[A-Za-z0-9_-]{43}$`), иначе 400 `validation` |
| Успех | `S(ReturnReminderView)`: `{ state: 'invalid' }` (неизвестный или истёкший токен, визит больше не «Выполнено») или `{ state: 'open', businessName, businessSlug, branchName, staffName, service: { nameRu, nameKy, nameEn } \| null, lastVisitAt, timeZone, elapsedDays, optedOut: 'none' \| 'business' \| 'all', rebook }`. `rebook = { action: 'slots' \| 'choose_staff' \| 'business_page', preset: { branchId, staffId, serviceIds }, webPath } \| null`; `null` — салон не принимает онлайн-записи, кнопки нет |
| Поведение | Только чтение: просмотр страницы ничего не пишет |
| Ошибки | 503; 400; 429; 500 |

<!-- api-contract: POST /api/return-reminders/opt-out -->
### POST `/api/return-reminders/opt-out`

| Часть | Контракт |
| --- | --- |
| Доступ | Анонимно, по токену |
| Вход | JSON strict `{ token, scope: 'business' \| 'all' }` («от этого салона» / «ни от каких салонов») |
| Успех | `S(ReturnReminderOptOutResponse)` — `{ state: 'opted_out' }` или `{ state: 'invalid' }`. Повтор идемпотентен. Для аккаунта отписка хранится по пользователю, для гостя — по телефону E.164 |
| Ошибки | 503; 400; 429; 500 |

## Не подтверждено этой работой

Фактические flags, OAuth provider settings, gateway-защита, состояние схемы/RLS, доставка OTP, распределённые replay/idempotency гарантии и соответствие live response описанию остаются **NOT_RUN**. Успешные ветки source-кода не являются evidence приёмки. Выявленные отсутствующие проверки доступа, условная state-проверка, неполная выдача и частичные side effects описаны для корректного использования и будущего исправления; source-код не изменялся.

# Telegram bot login с привязкой к браузеру

Статус: текущий протокол по исходникам, сверка 2026-11-01, шаг 7 — 2026-12-31. Runtime, deployed schema, flags и provider configuration: `NOT_RUN` / не установлены этой сверкой. Владелец: authentication / operations.

Этот документ сохраняет протокол browser bot login. Старые сведения о сервере, tunnel URL, локальном flag и применении миграции относились к сессии сентября 2026 и не являются текущим состоянием окружения. Они не задают очередь работ или разрешение на повторный запуск — [WEB handoff](WEB_AGENT_HANDOFF.md).

Общий выбор Telegram flow и env — [Telegram implementation](../TELEGRAM_AUTH_IMPLEMENTATION.md). HTTP inputs/errors/limits — [CLIENT_AND_AUTH_FLOWS](api/CLIENT_AND_AUTH_FLOWS.md). Для отдельного разрешённого локального smoke — [LOCAL_TELEGRAM_TESTING](LOCAL_TELEGRAM_TESTING.md); deployment — [Operations](OPERATIONS.md).

## Назначение и включение

Flow входит в профиль с verified Telegram binding. **С 21.12.2026 он и регистрирует**, как legacy Widget: если `finish` вернул `not_linked`, HTTP handler проверяет, что попытка в этом браузере одобрена ботом именно для этого Telegram, и `createAccountForNewTelegram` ([telegramLoginService](../apps/web/src/lib/telegramLoginService.ts)) создаёт пользователя `telegram_<id>@telegram.local` с профилем `telegram_verified = true` и именем из Telegram; второй `finish` поглощает попытку и выдаёт сессию. **С 2 января 2027 сначала вопрос** (W-026): без `createAccount: true` в `finish` аккаунт не создаётся, ответ — `{status:"new_account"}`, попытка остаётся открытой, и страница спрашивает «Вы впервые в Kelchi?». «У меня уже есть аккаунт» закрывает попытку. Если id уже стоит в чужом профиле без подтверждения, аккаунт не создаётся и не захватывается: остаётся ответ «не подключён». Если пользователь создан, а профиль не записался, вход не выдаётся; следующая попытка находит этого пользователя по его адресу (`find_accounts_by_contact`, только подтверждённый) и дописывает профиль, если в этот аккаунт ещё никто не входил. Пользователя, у которого профиль есть, она не трогает: владелец мог отвязать этот Telegram намеренно (B-114). Так же, но без вопроса, работают Widget и вход из приложения: там аккаунт создаётся, когда бот подтверждает вход. Переназначения Telegram, reset password и изменения notification preferences в цепочке нет. Включено на production 21.12.2026 (`NEXT_PUBLIC_TELEGRAM_BOT_LOGIN_ENABLED=true`).

[HTTP handler](../apps/web/src/lib/telegramWebLoginHttpService.ts) включается только при `NEXT_PUBLIC_TELEGRAM_BOT_LOGIN_ENABLED === 'true'`; отсутствие/другое значение даёт 503. [SignInPageView](../apps/web/src/app/auth/sign-in/SignInPageView.tsx) при выключенном flag показывает legacy Widget. Это кодовое поведение, не подтверждение фактического production flag. Mobile auth и profile link сохраняют отдельные протоколы и gates.

Нужны `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME` выбранного бота, `TELEGRAM_BOT_TOKEN` для сообщений, `TELEGRAM_WEBHOOK_SECRET` для входящего webhook, согласованный HTTPS origin и необходимые server Supabase settings. Для этого bot flow `/setdomain` legacy Widget не участвует; корректный webhook нужен. `TELEGRAM_MOBILE_BOT_SECRET` относится к другой, mobile-ветке.

## Протокол

[Route](../apps/web/src/app/api/auth/telegram/web-login/route.ts) экспортирует POST `/api/auth/telegram/web-login`; [service](../apps/web/src/lib/telegramWebLoginService.ts) хранит attempts; [webhook service](../apps/web/src/lib/telegramWebLoginWebhookService.ts) принимает решения бота.

1. Browser вызывает `create` с точным `Origin`, совпадающим с public HTTPS origin. Create/finish отклоняют уже вошедшего пользователя.
2. Create генерирует независимые token и browser secret по 24 случайных байта, сохраняет SHA-256 hashes. Ответ содержит token, ISO expiresAt, code для сравнения и botDeepLink. Browser secret сохраняется в `__Host-kezek-telegram-login`: Secure, HttpOnly, SameSite=Strict, Path=/, Max-Age=300; в JSON/боту он не передаётся.
3. Bot payload `kw1_...` и callback `kw1:ok/no:...` отделены от profile-link/mobile prefixes. [Общий webhook](../apps/web/src/lib/telegramWebhookHttpService.ts) сначала проверяет secret header. Web-login handler принимает только private chat с `chat.id === actor.id` и положительным safe integer actor ID.
4. Первый Telegram actor занимает attempt; другой actor не может подтвердить её. Бот показывает код сравнения и предупреждение подтверждать только самостоятельно начатый вход. Code — визуальная подсказка, не credential для входа.
5. Status требует исходные browser cookie и token. Telegram account раскрывается только для approved attempt; затем исходный браузер передаёт `finish` и подтверждённый `telegramId`.
6. [SQL transition](../supabase/migrations_archive/20260917130000_telegram_web_login_attempts.sql) блокирует строку `FOR UPDATE`, проверяет browser hash, actor, статус, TTL и актуальную verified связь в `profiles`. После успешного finish помечает attempt consumed и возвращает user ID. Повторный finish закрытой attempt отклоняется.
7. HTTP service получает Auth user, вызывает `generateLink` и `verifyOtp`, проверяет совпадение user ID, узнаёт, куда человеку идти ([после входа](SIGN_IN.md#после-входа); страницу, с которой он пришёл, браузер передаёт в `redirect`), и прикрепляет cookies сессии к ответу. `generateLink` в этом пути не отправляет email. JSON возвращает `{ok:true,data:{status:"signed_in",redirect:"/staff"}}`, не session tokens. Cookie attempt очищается.

Начатую attempt (token, код сравнения, ссылка на бота, срок) страница держит в `sessionStorage` вкладки (`kezek_telegram_login`) и после перезагрузки продолжает её: телефон выгружает страницу, пока человек в Telegram, а внутри Instagram ссылка на бота открывается на её месте. Одним token войти нельзя: сервер требует и HttpOnly cookie этого браузера. Запись удаляется после входа, отмены, истечения срока и нового create.

Срок attempt — **5 минут**. Новое create заменяет browser-cookie: доступ к прежним attempts из других вкладок этого браузера теряется. Cancel завершает attempt раньше. HTTP ответы handler используют `Cache-Control: no-store` и `Referrer-Policy: no-referrer`.

## Границы SQL и сессии

В migration source таблица `telegram_web_login_attempts` имеет RLS, отозванные права public/anon/authenticated и доступ service role; transition RPC доступен service role. Поиск migrations при этой сверке не нашёл последующего определения этой функции. Наличие файла не подтверждает применённую схему или фактические grants удалённой базы.

Атомарность относится к **SQL consumption одной attempt**. Выпуск Supabase session идёт после consumption отдельными вызовами. Если target/email/link/verify недоступны или ответ потерян, consumed attempt не возвращается в pending; нужен новый flow, а не повторная выдача session по старой attempt. Это не общая транзакция Auth и Postgres.

Описание browser binding не переносится на [mobile-exchange](api/AUTH_AND_INTEGRATIONS.md), где остаётся отдельный OPEN risk. Подключение нового bot flow также не выключает legacy endpoints автоматически — [Engineering findings](ENGINEERING_FINDINGS.md).

## Что проверить для разрешённого rollout

До включения в конкретной среде требуется отдельно подтвердить schema/grants, согласованность bot identity/secret/origin, доступность webhook и существующий verified профиль. Полезные сценарии: связанный и несвязанный аккаунт, чужой Telegram actor, cancel в браузере/боте, expiry, повтор callbacks/finish, две вкладки, reload и ошибка session после consume. Эта сверка их **не выполняла**.

Попытки, просроченные больше суток, удаляет ежедневная задача ([`prune_service_rows`](../DATA_RETENTION.md)). Истечение TTL само по себе строк не удаляет.

В репозитории есть [DB test script](../scripts/test-telegram-web-login-db.mjs) и связанные HTTP/webhook/component tests. Их наличие не является результатом выполнения; выбранные проверки запускают по новой разрешённой задаче и [CONTRIBUTING](../CONTRIBUTING.md), без возобновления исторической кампании.

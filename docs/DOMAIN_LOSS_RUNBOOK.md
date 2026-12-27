# Адрес сайта: потеря kezek.kg и переезд на kelchi.kg

Актуализировано: 2026-12-27. Аудитория: владелец проекта и эксплуатация. Статус: сайт работает на `https://kelchi.kg` ([что где стоит](#переезд-на-kelchikg)). Первая половина документа — история ноября 2026, когда `kezek.kg` достался другому человеку.

## Что произошло

`kezek.kg` перешёл к третьему лицу. Зона домена переписана 12 ноября 2026 (SOA serial `2026111201`): A-записи нет, `www` не существует, Vercel помечает домен как misconfigured. Сейчас домен никуда не ведёт, но новый владелец может направить его на свой сервер в любой момент. Всё, что проект отправляет на `kezek.kg`, тогда попадёт к нему. Причина, судя по реестру `.kg`: домен не продлили вовремя, и 21 сентября 2026 его зарегистрировал заново другой человек.

## Что уже сделано (17 ноября)

| Где | Было | Стало |
| --- | --- | --- |
| Частые cron-задания | workflow GitHub по умолчанию слал `CRON_SECRET` на `https://kezek.kg` (ни разу не запустился) | workflow удалён; задания вызывает [pg_cron из Supabase](../CRON_SETUP.md) на адрес из Vault (`kezek_cron_origin`), `CRON_SECRET` ротирован |
| Supabase Auth | Site URL `https://kezek.kg/`, redirect на `kezek.kg`, `localhost` и временный `trycloudflare` | Site URL `https://kezek.vercel.app`; redirect: `kezek://auth/callback`, `https://kezek.vercel.app/**`, `http://localhost:3000/**`. Остальные настройки Auth не тронуты |
| Уведомления о бронях | `vercel.app` подменялся на `kezek.kg` во всех ссылках | ссылки строятся от `NEXT_PUBLIC_SITE_ORIGIN` |
| Алерты health-check | запасной адресат `EMAIL_FROM` или `admin@kezek.kg` | только явный `ALERT_EMAIL_TO`, иначе письмо не отправляется |
| Мобильное приложение | API, deep links и вход в веб-кабинет с access/refresh token в URL шли на `kezek.kg` | `kezek.vercel.app`; веб-кабинет открывается одноразовым кодом ([handoff](api/AUTH_AND_INTEGRATIONS.md)) |
| Vercel env | `NEXT_PUBLIC_SITE_ORIGIN=https://kezek.kg` | `https://kezek.vercel.app` (production, preview, development) |
| SEO | sitemap с `http://localhost:3000`, hreflang на `kezek.app`, относительный sitemap в robots | всё от `NEXT_PUBLIC_SITE_ORIGIN` |

Пользователей с email на `kezek.kg` (включая служебный `whatsapp.kezek.kg`) в проде нет, так что перехват сброса пароля через почту домена невозможен (проверено запросом к `auth.users` 17 ноября, только агрегаты).

## Что должен сделать владелец (по убыванию срочности)

Список ноября 2026, сделанный для прежнего адреса. Пункты 1–6 и 8 закрыты переездом; что осталось сейчас — в [OWNER_ACTIONS](OWNER_ACTIONS.md).

1. ~~**Supabase → Authentication → URL Configuration.**~~ Сделано 17 ноября по согласованию (`supabase config push` с объявленными только `site_url` и `additional_redirect_urls`; diff после применения пуст). Прежние значения: Site URL `https://kezek.kg/`; redirect `kezek://auth/callback`, `https://kezek.kg/auth/callback-mobile`, `https://kezek.kg/auth/callback-yandex`, `http://localhost:3000/auth/callback/google`, `http://localhost:3000/**`, `http://localhost:3000/auth/callback-yandex`, `https://fotos-clearing-cuisine-owns.trycloudflare.com/auth/callback/google*`. Если `CRON_SECRET` был сохранён и в секретах GitHub, его можно удалить: workflow больше нет.
2. **Telegram.** В @BotFather для бота `kezek_auth_bot` выполнить `/setdomain` → `kezek.vercel.app`; иначе виджет входа на новом адресе не работает, а на `kezek.kg` выдавал бы подписанные данные входа чужому сайту. Если у бота задан webhook на `kezek.kg`, перенастроить на `https://kezek.vercel.app/api/webhooks/telegram` (секрет тот же `TELEGRAM_WEBHOOK_SECRET`). Проще — кнопка «Подключить бота» в супер-админке: «Тарифы» → «Настройки» → «Бот Telegram».
3. **Meta (WhatsApp Cloud API).** Callback URL вебхука → `https://kezek.vercel.app/api/webhooks/whatsapp`; иначе входящие сообщения клиентов (номера и текст) пойдут на `kezek.kg`. Заодно добавить в Vercel `WHATSAPP_APP_SECRET` (без него вебхук отвечает 503).
4. **Yandex OAuth** (oauth.yandex.ru): добавить Redirect URI `https://kezek.vercel.app/auth/callback-yandex`, старый удалить.
5. **Google Cloud Console** (если используется One Tap / JavaScript origins): добавить `https://kezek.vercel.app`, убрать `kezek.kg`. Redirect URI Supabase (`…supabase.co/auth/v1/callback`) не меняется.
6. **Vercel → Project → Domains:** удалить `kezek.kg` из проекта.
7. **Мобильное приложение:** собрать и раздать новую сборку. В уже установленных сборках API зашит на `kezek.kg`: они не работают и, если домен оживёт, будут отправлять туда bearer-токены. OTA (expo-updates) в проекте не настроен, поэтому старые сборки нужно удалить с устройств.
8. **Почта.** `EMAIL_FROM=noreply@mail.kezek.kg` использует потерянный домен: DNS-записи DKIM/SPF исчезли, письма будут отклоняться или попадать в спам. Для писем нужен свой домен с записями Resend; `kezek.vercel.app` для почты не подходит.
9. **Сессии (по желанию).** В браузерах, где входили на `kezek.kg`, остались cookie и localStorage этого origin; если новый владелец поднимет сайт, он сможет их прочитать при визите. Живых сессий в проде 4. Отозвать все можно одним SQL `delete from auth.sessions;`: все пользователи выйдут.

## Переезд на kelchi.kg

Сделан 27 декабря 2026. Адрес сервиса — `https://kelchi.kg`, имя — Kelchi. Домен зарегистрирован на владельца в cctld.kg и оплачен до 27 декабря 2027.

| Где | Что стоит |
| --- | --- |
| Vercel → Domains | `kelchi.kg` — главный, `www.kelchi.kg` ведёт на него (308). Серверы имён — Vercel (`ns1.vercel-dns.com`, `ns2.vercel-dns.com`), поэтому все DNS-записи, в том числе почтовые, лежат там: Domains → kelchi.kg → DNS Records |
| Адрес для ссылок | задан в коде: [siteOrigin.ts](../apps/web/src/lib/siteOrigin.ts). В Vercel в `NEXT_PUBLIC_SITE_ORIGIN` и `EMAIL_FROM` ещё записаны прежние адреса: сайт их не учитывает, поправит владелец ([строка 42](OWNER_ACTIONS.md)) |
| Supabase Auth | Site URL `https://kelchi.kg`; адреса возврата `kezek://auth/callback`, `https://kelchi.kg/**`, `https://kezek.vercel.app/**`, `http://localhost:3000/**` |
| Яндекс OAuth | добавлены `https://kelchi.kg/auth/callback-yandex` и hostname `https://kelchi.kg`, прежние оставлены |
| Cloudflare Turnstile | в виджете оба адреса |
| Почта | `mail.kelchi.kg` подтверждён в Resend, отправитель `Kelchi <noreply@mail.kelchi.kg>` ([подробнее](OWNER_SETUP.md#почта-r25-21)) |
| Приложение | адрес в коде — `kelchi.kg`, ссылки открываются с обоих адресов; заработает с новой сборкой ([список](mobile/BUILD_CHECKLIST.md)) |

После переезда всем нужно войти заново: вход хранится в браузере отдельно для каждого адреса.

### Прежний адрес остаётся

Страницы `kezek.vercel.app` переводят на тот же путь `kelchi.kg`, поэтому старые ссылки, QR-коды и письма работают. Правило — в [next.config.ts](../apps/web/next.config.ts), проверка — в [formerHostRedirect.test.ts](../apps/web/src/__tests__/lib/formerHostRedirect.test.ts). Отвечают на месте и никуда не переводят: `/api`, `/admin/api`, `/dashboard/api`, `/sb`, `/.well-known`, возврат после входа `/auth/callback…`, отмена записи из открытой вкладки и файлы.

**Не отвязывайте `kezek.vercel.app` от проекта в Vercel.** На нём держатся:

- установленные сборки приложения: адрес зашит в них при сборке;
- таймеры базы: `kezek_cron_origin` в Vault намеренно остаётся прежним ([почему](../CRON_SETUP.md));
- сообщения от Telegram и Meta, пока их не переключили.

**Перевод временный (307).** Постоянный (308) браузеры запоминают, и вернуть прежний адрес было бы нельзя. После недели спокойной работы, не раньше 3 января 2027, поставьте в том же правиле `permanent: true`: поисковики перенесут страницы на новый адрес.

### Если на новом адресе что-то сломалось

1. Vercel → Deployments → последняя выкладка до переезда → **Instant Rollback**: сайт снова живёт на прежнем адресе.
2. Supabase → Authentication → URL Configuration: Site URL обратно на `https://kezek.vercel.app`.
3. В коде вернуть прежний `DEFAULT_SITE_ORIGIN` ([siteOrigin.ts](../apps/web/src/lib/siteOrigin.ts)) и убрать перевод страниц в [next.config.ts](../apps/web/next.config.ts), иначе следующая сборка снова уведёт на новый адрес. Одной переменной `NEXT_PUBLIC_SITE_ORIGIN` для этого мало: прежний адрес в ней не действует.

### Срок

Продление — 2 351,82 сома в год, списывается только со счёта в кабинете cctld.kg. Через 30 дней после срока домен может взять любой: так был потерян `kezek.kg`. За 60 дней до срока ежедневная проверка начнёт предупреждать, срок виден и в супер-админке («Health Check»). После продления сдвиньте дату в [siteAddressHealth.ts](../apps/web/src/lib/siteAddressHealth.ts). Поддержка регистратора — support@cctld.kg, +996 (312) 96-44-88. Чтобы передать домен компании, владелец пишет письмо на admin@cctld.kg.

В коде публичный адрес задаётся одной переменной через [siteOrigin.ts](../apps/web/src/lib/siteOrigin.ts); `kezek.kg` остаётся только в UID календарных событий (непрозрачный идентификатор, смена дублировала бы события у пользователей).

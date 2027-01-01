# Заголовки безопасности веб-приложения

Статус: справочник. Сверено по исходникам 1 декабря 2026 (пакет безопасности 3B); в браузере на развёрнутом сайте не проверялось. Строки о карте — 1 января 2027. Сопровождение: сопровождающий репозитория.

Для кого: разработчик, который добавляет на страницу внешний скрипт, iframe, шрифт или запрос к новому хосту, и тот, кто разбирает отказ CSP в консоли браузера. Источник правды — [next.config.ts](../apps/web/next.config.ts) (`securityHeaders`, применяется ко всем путям) и [middleware](../apps/web/src/middleware.ts) (`applySecurityHeaders`: те же значения, кроме CSP, на ответах, которые middleware строит сам). Тест: [securityHeaders.test.ts](../apps/web/src/__tests__/lib/securityHeaders.test.ts).

## Заголовки

| Заголовок | Значение | Почему |
| --- | --- | --- |
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains; preload` | Только HTTPS на два года |
| `X-Frame-Options` | `DENY` | Сайт никто не встраивает: своих iframe нет, приложение открывает карту в WebView как страницу верхнего уровня. Дублирует `frame-ancestors 'none'` для старых браузеров |
| `X-Content-Type-Options` | `nosniff` | Браузер не угадывает тип ответа (важно для файлов публичного бакета `avatars`) |
| `X-XSS-Protection` | `0` | Старый XSS-фильтр удалён из браузеров, а где остался, сам бывает источником утечек; защиту даёт CSP |
| `Referrer-Policy` | `origin-when-cross-origin` | Внешним сайтам уходит только origin |
| `Permissions-Policy` | `camera=(), microphone=(self), geolocation=(self)` | Геолокация нужна карте «Ближайший ко мне», микрофон — чату записи (диктовка сообщения) |

## Content-Security-Policy

| Директива | Значение | Кто использует |
| --- | --- | --- |
| `default-src` | `'self'` | Всё, что не перечислено ниже |
| `script-src` | `'self' 'unsafe-eval' 'unsafe-inline'`, `telegram.org`, `challenges.cloudflare.com` | Виджет входа Telegram, Turnstile гостевой записи. Библиотека карты лежит на нашем сайте ([карта](MAP.md)) |
| `style-src` | `'self' 'unsafe-inline' https://fonts.googleapis.com` | Inline-стили React/Next |
| `img-src` | `'self' data: https: blob:` | Фото из Supabase Storage, аватары Telegram |
| `font-src` | `'self' data: https://fonts.gstatic.com` | Шрифты отдаются локально (`next/font/local`) |
| `connect-src` | `'self'`, `https://*.supabase.co`, `wss://*.supabase.co`, `https://*.ingest.sentry.io`, `https://*.sentry.io`, `https://www.cloudflare.com`, `https://tiles.openfreemap.org` (+ loopback Supabase при локальном стеке) | Supabase REST/Realtime, Sentry, контрольная проба `/network-check`, куски карты |
| `frame-src` | `'self'`, `https://oauth.telegram.org`, `https://challenges.cloudflare.com` | iframe виджета Telegram и Turnstile |
| `object-src` | `'none'` | Плагины не нужны |
| `base-uri` | `'self'` | Внедрённый `<base>` не переадресует относительные ссылки |
| `form-action` | `'self'` | Формы отправляются только на свой сайт. Вход через Google и Яндекс — переход верхнего уровня из JS (Supabase OAuth, `/api/auth/yandex/*`), а не отправка формы на чужой хост; Telegram — iframe виджета |
| `frame-ancestors` | `'none'` | Защита от clickjacking |
| `upgrade-insecure-requests` | — | Случайные http-ссылки грузятся по https |

Пакет 3B убрал из `connect-src` хосты `graph.facebook.com` (WhatsApp Cloud API) и `api.telegram.org` (Bot API): к ним обращается только сервер, а CSP действует лишь в браузере. Из `frame-src` убран `www.google.com`: Google-вход не использует iframe, карты Google открываются ссылкой. `frame-ancestors` и `X-Frame-Options` ужесточены с `SAMEORIGIN` до запрета.

## Своя политика у файлов карты

Библиотека [карты](MAP.md) работает двумя половинами: одна на странице, другая отдельно от неё (worker), и куски карты скачивает вторая. Она слушается не политики страницы, а той, что пришла вместе с её файлом, и браузер хранит их вместе. Поэтому у `/vendor/*` два своих заголовка, остальные общие:

| Заголовок | Значение | Почему |
| --- | --- | --- |
| `Content-Security-Policy` | `default-src 'none'; script-src 'self'; connect-src https:` | Хост не назван нарочно. Если карта переедет на другой источник, она откроется и у тех, у кого в браузере лежит прежний файл. Нового пути наружу это не открывает: картинки страница и так берёт с любого `https` |
| `Cache-Control` | `public, max-age=86400, stale-while-revalidate=31536000` | Версия стоит в адресе, файл под ним не меняется. Раз в сутки браузер узнаёт, не изменились ли файл и его заголовки. Кто умеет, показывает сохранённый, не дожидаясь ответа |

## Почему в script-src нет nonce

Строгая CSP с nonce (`'nonce-…' 'strict-dynamic'` без `'unsafe-inline'`) требует нового случайного значения в каждом ответе. В Next.js nonce передаётся из middleware в рендер через заголовок запроса, и тогда каждая страница рендерится динамически: статическая генерация и кэш CDN для публичных страниц (главная, каталог, `/b/{slug}`) перестают работать. На Vercel (регион arn1) это заметно увеличивает задержку и расход функций для каждого посетителя.

Поэтому выбран компромисс: `'unsafe-inline'` остаётся (без него не работают inline-скрипты гидрации Next), `'unsafe-eval'` нужен виджету входа Telegram (он выполняет `data-onauth` через `eval`; карте он больше не нужен), а защиту дают ограниченный список хостов, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'` и экранирование вывода в React. Пересмотреть решение стоит, если публичные страницы станут динамическими по другой причине или Next.js научится nonce без динамического рендера (например, через hash-based CSP для статических страниц).

## Как добавить новый внешний хост

1. Найти, какой ресурс грузит браузер (скрипт, iframe, `fetch`/WebSocket, изображение) — от этого зависит директива. Серверные вызовы в CSP не добавляются.
2. Добавить хост в `next.config.ts` с комментарием, кто его использует, и обновить таблицу выше и тест.
3. Проверить в браузере: в консоли не должно быть сообщений `Refused to … because it violates the Content-Security-Policy`. Сборка `pnpm -C apps/web build` проверяет только то, что конфигурация компилируется.

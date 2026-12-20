# Заголовки безопасности веб-приложения

Статус: справочник. Сверено по исходникам 1 декабря 2026 (пакет безопасности 3B); в браузере на развёрнутом сайте не проверялось. Сопровождение: сопровождающий репозитория.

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
| `script-src` | `'self' 'unsafe-eval' 'unsafe-inline'`, `api-maps.yandex.ru`, `yandex.ru`, `yastatic.net`, `telegram.org`, `challenges.cloudflare.com` | Яндекс Карты (загрузчик и бандлы), виджет входа Telegram, Turnstile гостевой записи |
| `style-src` | `'self' 'unsafe-inline' https://fonts.googleapis.com` | Inline-стили React/Next |
| `img-src` | `'self' data: https: blob:` | Фото из Supabase Storage, тайлы карт, аватары Telegram |
| `font-src` | `'self' data: https://fonts.gstatic.com` | Шрифты отдаются локально (`next/font/local`) |
| `connect-src` | `'self'`, `https://*.supabase.co`, `wss://*.supabase.co`, `https://*.ingest.sentry.io`, `https://*.sentry.io`, `https://www.cloudflare.com`, `https://log.api-maps.yandex.ru` (+ loopback Supabase при локальном стеке) | Supabase REST/Realtime, Sentry, контрольная проба `/network-check`, телеметрия карт |
| `frame-src` | `'self'`, `https://yandex.ru`, `https://oauth.telegram.org`, `https://challenges.cloudflare.com` | iframe виджета Telegram и Turnstile; `yandex.ru` оставлен для загрузчика карт (не проверено, что он нужен) |
| `object-src` | `'none'` | Плагины не нужны |
| `base-uri` | `'self'` | Внедрённый `<base>` не переадресует относительные ссылки |
| `form-action` | `'self'` | Формы отправляются только на свой сайт. Вход через Google и Яндекс — переход верхнего уровня из JS (Supabase OAuth, `/api/auth/yandex/*`), а не отправка формы на чужой хост; Telegram — iframe виджета |
| `frame-ancestors` | `'none'` | Защита от clickjacking |
| `upgrade-insecure-requests` | — | Случайные http-ссылки грузятся по https |

Пакет 3B убрал из `connect-src` хосты `graph.facebook.com` (WhatsApp Cloud API) и `api.telegram.org` (Bot API): к ним обращается только сервер, а CSP действует лишь в браузере. Из `frame-src` убран `www.google.com`: Google-вход не использует iframe, карты Google открываются ссылкой. `frame-ancestors` и `X-Frame-Options` ужесточены с `SAMEORIGIN` до запрета.

## Почему в script-src нет nonce

Строгая CSP с nonce (`'nonce-…' 'strict-dynamic'` без `'unsafe-inline'`) требует нового случайного значения в каждом ответе. В Next.js nonce передаётся из middleware в рендер через заголовок запроса, и тогда каждая страница рендерится динамически: статическая генерация и кэш CDN для публичных страниц (главная, каталог, `/b/{slug}`) перестают работать. На Vercel Hobby (регион arn1) это заметно увеличивает задержку и расход функций для каждого посетителя.

Поэтому выбран компромисс: `'unsafe-inline'` остаётся (без него не работают inline-скрипты гидрации Next), `'unsafe-eval'` нужен загрузчику Яндекс Карт, а защиту дают ограниченный список хостов, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'` и экранирование вывода в React. Пересмотреть решение стоит, если публичные страницы станут динамическими по другой причине или Next.js научится nonce без динамического рендера (например, через hash-based CSP для статических страниц).

## Как добавить новый внешний хост

1. Найти, какой ресурс грузит браузер (скрипт, iframe, `fetch`/WebSocket, изображение) — от этого зависит директива. Серверные вызовы в CSP не добавляются.
2. Добавить хост в `next.config.ts` с комментарием, кто его использует, и обновить таблицу выше и тест.
3. Проверить в браузере: в консоли не должно быть сообщений `Refused to … because it violates the Content-Security-Policy`. Сборка `pnpm -C apps/web build` проверяет только то, что конфигурация компилируется.

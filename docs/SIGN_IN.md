# Вход и привязка аккаунтов

Статус: действующая страница темы, сверено по исходникам 22 декабря 2026. Начинайте отсюда; остальные документы о входе уточняют один способ или одно решение.

## Какие способы есть

| Способ | Сайт | Приложение | Как устроен | Подробности |
| --- | --- | --- | --- | --- |
| Google | Да | Да | OAuth через Supabase; приложение открывает браузер и возвращается по `kezek://auth/callback` | [Решение](MOBILE_GOOGLE_AUTH_ADR.md), [настройка](MOBILE_GOOGLE_AUTH_EPIC2_CONFIG.md), [выпуск и откат](MOBILE_GOOGLE_AUTH_ROLLOUT_RUNBOOK.md) |
| Telegram | Да | Да | Подтверждение в боте. На сайте — своя кнопка (`NEXT_PUBLIC_TELEGRAM_BOT_LOGIN_ENABLED=true`) вместо старого виджета, в приложении — ссылка на бота | [Все сценарии и секреты](../TELEGRAM_AUTH_IMPLEMENTATION.md), [вход на сайте](TELEGRAM_WEB_LOGIN.md), [локальная проверка](LOCAL_TELEGRAM_TESTING.md) |
| Яндекс | Да | Да, со следующей сборки | OAuth на нашем сервере; приложение открывает браузер и обменивает одноразовый код | [Контракты](api/CLIENT_AND_AUTH_FLOWS.md) |
| WhatsApp | Да | Да | Код из шаблона Meta; сайт и приложение используют одни маршруты | [Настройка](../WHATSAPP_SETUP.md), [провайдер](MOBILE_WHATSAPP_PROVIDER_SETUP.md), [смена шаблона](MOBILE_WHATSAPP_AUTH_TEMPLATE_MIGRATION_CHECKLIST.md), [решение](MOBILE_WHATSAPP_AUTH_ADR.md), [метрики](WHATSAPP_MOBILE_ALERTS_DASHBOARD.md) |
| Apple | Нет | Только iOS; код готов | Токен Apple передаётся в Supabase; нужны аккаунт Apple Developer и iOS-сборка | [Шаги владельца](OWNER_SETUP.md#вход-через-apple-r25-06) |

## Внутри Instagram, Facebook и TikTok

Эти приложения открывают ссылку в своём окне, а Google в таких окнах никого не впускает. Страница входа узнаёт такое окно и вместо кнопки Google говорит, как открыть Kelchi в обычном браузере; Telegram, Яндекс и WhatsApp остаются. Начатый вход через Telegram переживает перезагрузку страницы: телефон часто выгружает её, пока человек подтверждает вход в боте ([протокол](TELEGRAM_WEB_LOGIN.md#протокол)).

На iPhone узнаются только Instagram, Threads, Facebook и TikTok: окно другого приложения там не отличить от Kelchi, добавленного на экран «Домой», а в нём Google работает. Код — [inAppBrowser.ts](../apps/web/src/lib/inAppBrowser.ts).

## Привязка к существующему аккаунту

Способы входа привязываются и отвязываются в профиле. Telegram привязывается через бота ([решение](TELEGRAM_LINKING_ADR.md), [протокол](TELEGRAM_PROFILE_LINK.md)) и после этого служит ещё и каналом уведомлений.

## После входа

Куда попадает человек с несколькими ролями и как выбирается бизнес — [правила выбора бизнеса](USER_CURRENT_BUSINESS_INVARIANTS.md) и [алгоритм на сервере](BIZ_CONTEXT_RESOLVER_ADR.md); что проверять при смене кабинета — [сценарии](ROLE_SWITCHING_TEST_SCENARIOS.md).

## Где контракты и настройка

- HTTP-маршруты: [вход, привязка, приложение](api/CLIENT_AND_AUTH_FLOWS.md) и [сессия, вебхуки](api/AUTH_AND_INTEGRATIONS.md).
- Переменные: [ENV_GUIDE](../ENV_GUIDE.md). Что вводит владелец — [OWNER_SETUP](OWNER_SETUP.md#переменные-окружения-в-vercel).
- Адреса возврата при переезде на новый домен — [DOMAIN_LOSS_RUNBOOK](DOMAIN_LOSS_RUNBOOK.md).

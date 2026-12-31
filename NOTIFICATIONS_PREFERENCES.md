# Предпочтения и доставка уведомлений

Статус: текущая модель по исходникам, сверка 2026-11-18; получатели уведомлений о брони — 2027-01-01. Runtime и доставка провайдерами: `NOT_RUN`. Владелец: backend / notifications. Этот документ описывает существующие различия по каналам и ролям; наличие preference в профиле не означает, что каждый отправщик его применяет.

Контракты: [notify и интеграции](docs/api/AUTH_AND_INTEGRATIONS.md), [профиль и auth flows](docs/api/CLIENT_AND_AUTH_FLOWS.md). Конфигурация: [WhatsApp](WHATSAPP_SETUP.md), [Telegram](TELEGRAM_AUTH_IMPLEMENTATION.md). Эксплуатация и риски: [Operations](docs/OPERATIONS.md), [Engineering findings](docs/ENGINEERING_FINDINGS.md).

## Данные предпочтений

| Данные | Что читает текущая реализация |
| --- | --- |
| `profiles.notify_email` | Разрешение email для клиента, мастера и владельца в booking orchestrator; `null`/отсутствие profile дают runtime fallback `true` |
| `user_notification_emails` | Участники используют строки с `verified=true` и `enabled=true`. Адреса нормализуются и дедуплицируются; если список пуст или чтение завершилось ошибкой, остаётся fallback email роли |
| `profiles.whatsapp_phone`, `whatsapp_verified`, `notify_whatsapp` | Подтверждённый адрес канала отдельно от контактного `phone`. О брони в WhatsApp пишем только клиенту |
| `profiles.telegram_id`, `telegram_verified`, `notify_telegram` | Идентификатор Telegram пользователя и состояние привязки. Sender использует ID как private-chat destination, не как произвольный group chat |
| `businesses.email_notify_to` | Дополнительные email-получатели брони. Это не primary email владельца и не настройка его личного согласия |
| `profiles.notify_sms` | Сохраняется profile update service, но booking orchestrator ниже не выполняет SMS-отправку. Аналогично наличие типа/экрана push не доказывает push-доставку этим orchestrator |

Источник загрузки — [ParticipantDataService](apps/web/src/lib/notifications/ParticipantDataService.ts). Здесь описаны fallback в коде, а не предположения о defaults фактической базы.

[User notification email service](apps/web/src/lib/userNotificationEmailService.ts) синхронизирует источники подтверждённого account email и Google identity email через RPC; Yandex email добавляет только OAuth callback Yandex из ответа самого Yandex. `user_metadata` пользователь редактирует сам, поэтому он ничего не доказывает, а SQL `sync_user_notification_email` отказывает (`NOTIFICATION_EMAIL_NOT_PROVEN`) адресу, который не подтверждён `auth.users`, `auth.identities` или защищённым `profiles.yandex_id` (ENG-81). `/api/profile/notification-emails` и изменения предпочтений описаны в [CLIENT_AND_AUTH_FLOWS](docs/api/CLIENT_AND_AUTH_FLOWS.md). Пустой список enabled email **не является общим запретом отправки**: для этого в booking flow используется также `notify_email=false`.

## Кто получает уведомления о брони

Человеку одно сообщение, через первый канал, который до него доходит (решение владельца от 1 января 2027). Порядок, проверки и исключения описаны в одном месте: [README уведомлений, «Человеку одно сообщение»](apps/web/src/lib/notifications/README.md#человеку-одно-сообщение).

| Получатель | Порядок каналов |
| --- | --- |
| Клиент с аккаунтом | Telegram → приложение → WhatsApp → письмо на подтверждённый адрес |
| Гость | Telegram, если гость сам привязал чат к записи; иначе никакой: адрес и номер вписаны руками |
| Мастер, владелец | Telegram → приложение → письмо. WhatsApp никогда |
| Адреса бизнеса (`businesses.email_notify_to`) | Письмо всегда: это ящики заведения, а не человек. Экрана для них нет |

Доставку планирует [BookingNotificationPlanner](apps/web/src/lib/notifications/BookingNotificationPlanner.ts) в outbox, получателей выбирают [emailRecipients](apps/web/src/lib/notifications/emailRecipients.ts), [whatsappRecipients](apps/web/src/lib/notifications/whatsappRecipients.ts) и [telegramRecipients](apps/web/src/lib/notifications/telegramRecipients.ts), отправляет cron `booking-notifications` ([outboxWorker](apps/web/src/lib/notifications/outboxWorker.ts)).

## Сохранение профиля

[Profile update service](apps/web/src/lib/profileUpdateService.ts) получает текущего пользователя и:

- Сохраняет `notify_email` и `notify_sms`, по умолчанию `true` при отсутствии поля.
- Разрешает `notify_whatsapp=true` только если текущий profile содержит WhatsApp phone и verified; `notify_telegram=true` — только если есть Telegram ID и verified.
- Если передан `notification_emails`, вызывает `set_my_notification_email_preferences` после profile upsert. Ошибка RPC может вернуться после уже сохранённого profile; общей транзакции этих действий нет.

HTTP handler делает type cast body, а не полную Zod-валидацию. Это не универсальный PATCH с сохранением отсутствующих preferences: не следует отправлять неполное тело, предполагая, что пропущенные поля останутся прежними. Подробные входы и errors — [API flow handbook](docs/api/CLIENT_AND_AUTH_FLOWS.md).

## Что означает результат отправки

`POST /api/notify` принимает booking ID и тип события, проверяет пользователя и право на бронь и ставит событие в outbox (`enqueue_booking_notification`, [notifyBookingService](apps/web/src/lib/notifyBookingService.ts)). Получателей и тексты собирает [BookingNotificationPlanner](apps/web/src/lib/notifications/BookingNotificationPlanner.ts), отправляет cron `booking-notifications` ([outboxWorker](apps/web/src/lib/notifications/outboxWorker.ts)). Email использует `EMAIL_FROM`; конфигурация каналов описана в связанных руководствах.

Пример **формы** успешного ответа:

```json
{
  "ok": true,
  "data": {
    "queued": true,
    "event_id": "00000000-0000-0000-0000-000000000000"
  }
}
```

HTTP 200 означает, что событие поставлено в очередь, а не что сообщение доставлено. Если бронь уже в другом состоянии, ответ — 409 `notification_state_mismatch`; если очередь недоступна — 503.

Событие уникально для брони, её ревизии и типа: повторный `notify` возвращает то же событие и не отправляет сообщения второй раз, а каждая доставка внутри события имеет свой ключ. [outboxTransport](apps/web/src/lib/notifications/outboxTransport.ts) ограничивает ожидание провайдера; HTTP 429 и неизвестный исход письма возвращают событие в очередь с учётом `Retry-After`, а неизвестный исход WhatsApp или Telegram помечается для проверки, чтобы не отправить сообщение дважды. Измеренной пропускной способности [Operations](docs/OPERATIONS.md) не объявляет.

## Другие события

Заявки бизнеса/мастера/владельца используют отдельный [businessRoleApplicationNotificationService](apps/web/src/lib/businessRoleApplicationNotificationService.ts). Он проверяет profile preferences и verification для Telegram/WhatsApp и имеет собственные шаблоны и правила получателей. Таблицу выше нельзя переносить на все сообщения проекта.

Новые каналы и события должны явно определить источник согласия, подтверждение адресата, dedup/idempotency и результат частичной ошибки. До изменения реализации действующим фактом остаётся поведение связанных consumers, а не единая декларация в UI или типах.

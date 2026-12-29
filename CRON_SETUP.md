# Cron: Vercel, выполнение и восстановление

Актуализировано: 2026-12-30. Аудитория и владелец: эксплуатация. Статус: текущая реализация. До 24 декабря 2026 проект был на тарифе **Vercel Hobby**, который разрешает только ежедневные cron-задачи (сборка с минутным расписанием падает с ошибкой «Hobby accounts are limited to daily cron jobs»), поэтому частые задания запускает сама база. На Vercel Pro минутные расписания разрешены, но переносить задания незачем.

Документ объясняет конфигурацию, наблюдение и восстановление фоновых операций. Предпосылки: применённые миграции соответствующего релиза, серверный доступ к Supabase, секрет cron и настроенные зависимости. Общий порядок выпуска — [OPERATIONS](docs/OPERATIONS.md), переменные — [ENV_GUIDE](ENV_GUIDE.md), состояние — [PROJECT_STATUS](docs/PROJECT_STATUS.md).

## Один источник расписаний

[cronJobs.json](apps/web/src/config/cronJobs.json) задаёт двенадцать заданий. [Генератор](scripts/generate-cron-manifests.mjs) обновляет секцию `crons` в [корневом](vercel.json) и [web manifest](apps/web/vercel.json), сохраняя остальные настройки. Обе секции одинаковы; проверка также требует существующий GET handler для каждого пути.

```bash
node scripts/generate-cron-manifests.mjs --write
node scripts/generate-cron-manifests.mjs --check
```

Задания с `externalSchedule` (частые) в Vercel запускаются раз в сутки как запасной вариант, а по `externalSchedule` их вызывает сама база: [миграция pg_cron](supabase/migrations/20261117090000_pg_cron_http_jobs.sql) планирует `private.call_cron_endpoint(...)`, который через pg_net отправляет `GET <origin>/api/cron/...` с заголовком `Authorization: Bearer <CRON_SECRET>`. Workflow GitHub Actions для этого не подошёл: GitHub запускал расписания этого репозитория с опозданием на часы, а частый workflow за 4 часа не стартовал ни разу.

Таймеры намеренно ходят на служебный адрес `kezek.vercel.app`, а не на `kelchi.kg`: он принадлежит проекту Vercel и не может истечь. Если купленный домен однажды не продлят, `CRON_SECRET` не уйдёт чужому серверу, а задания не встанут. `/api` на этом адресе никуда не переводится ([правила](docs/DOMAIN_LOSS_RUNBOOK.md#прежний-адрес-остаётся)).

Адрес и секрет — данные окружения, а не схемы: они лежат в Supabase Vault под именами `kezek_cron_origin` (сейчас `https://kezek.vercel.app`, без пути) и `kezek_cron_secret` (то же значение, что `CRON_SECRET` в Vercel). Без них функция ничего не делает, поэтому локальные и CI-базы наружу не ходят. Задать или сменить их можно SQL-запросом от роли `postgres`:

```sql
select vault.create_secret('<CRON_SECRET>', 'kezek_cron_secret', 'Bearer secret for /api/cron/* calls made by pg_cron');
select vault.create_secret('https://kezek.vercel.app', 'kezek_cron_origin', 'Origin called by pg_cron HTTP jobs');
-- при ротации: select vault.update_secret(id, '<новое значение>') from vault.secrets where name = 'kezek_cron_secret';
```

При смене `CRON_SECRET` в Vercel нужен новый деплой и то же значение в Vault; смена публичного адреса сайта `kezek_cron_origin` не трогает. Последние ответы видны в `net._http_response` (хранятся 6 часов), запуски — в `cron.job_run_details` (хранятся неделю).

| Задание | Путь после `/api/cron/` | Расписание UTC (Vercel / pg_cron) | Допустимый возраст последнего успеха |
| --- | --- | --- | --- |
| Закрытие смен | `close-shifts` | `10 0 * * *` / `*/5 * * * *` | 30 минут |
| Рейтинги | `recalculate-ratings` | `0 3 * * *` | 27 часов |
| Retention | `data-retention` | `0 4 * * *` | 27 часов |
| Health alerts | `health-check-alerts` | `0 9 * * *` | 27 часов |
| Daily analytics | `analytics/daily` | `30 3 * * *` | 27 часов |
| Hourly analytics | `analytics/hourly-load` | `40 3 * * *` | 27 часов |
| Уведомления о брони | `booking-notifications` | `20 0 * * *` / `*/2 * * * *` | 30 минут, если worker включён |
| WhatsApp inbox | `whatsapp-inbox` | `30 0 * * *` / `*/2 * * * *` | 30 минут, если worker включён |
| Итоги недели ([WEEKLY_DIGEST](docs/digest/WEEKLY_DIGEST.md)) | `weekly-digest` | `15 2 * * *` / `5 * * * *` | 2 часа (без pg_cron — сутки: 08:15 Бишкека в понедельник и вторник; claim догоняет неделю до конца вторника) |

Помимо HTTP-заданий pg_cron выполняет SQL-обслуживание без вызова приложения: `purge_expired_holds` (каждую минуту), `cleanup_expired_whatsapp_otp_codes_hourly` (`0 * * * *`, удаляет коды старше суток) и `kezek_cleanup_telegram_profile_links` (`17 3 * * *`, удаляет запросы привязки Telegram, истёкшие больше суток назад). Ночью база убирает за собой сама: `kezek_job_log_cleanup` (`41 21 * * *`) удаляет запуски старше недели, `kezek_service_log_vacuum` (`46 21 * * *`) возвращает место в обоих журналах ([зачем](docs/OPERATIONS.md#нормы-внешних-сервисов)); его команда — один `VACUUM`, рядом с другими командами он не выполнится. С 18 ноября все они объявлены в миграциях (WhatsApp-задача до этого существовала только в проде, Telegram-очистка не запускалась вовсе — ENG-104).

Asia/Bishkek — UTC+6. Расписание хостинга задано в UTC; границы финансового дня и агрегатов определяются часовым поясом бизнеса. Pro / Enterprise допускают минутное расписание, но вызовы расходуют ресурсы Functions. Vercel не повторяет неуспешный cron автоматически: восстановление должно переживать следующий плановый запуск. [Лимиты Vercel](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing), [поведение cron](https://vercel.com/docs/schedules/cron-jobs/manage-cron-jobs).

### Соединения с базой

Сервер API Supabase (PostgREST) не пользуется соединением с базой, которое молчало 30 секунд, а открывает новое, поэтому первая страница после паузы ждёт дольше. 29 декабря 2026 таймер `kezek_api_connections` ([миграция](supabase/migrations/20261231880000_api_connections_stay_ready.sql)) каждые 20 секунд занимал все десять соединений, чтобы они не закрывались. 30 декабря он снят ([миграция](supabase/migrations/20261231900000_api_connections_timer_off.sql)): у бесплатной базы [до 0,5 ГБ памяти](https://supabase.com/docs/guides/platform/compute-and-disk), и постоянно готовые соединения отнимали её у всего остального. Замеры — в [B-105](docs/BUGS.md). Возвращать таймер имеет смысл, только когда у базы станет больше памяти ([OWNER_ACTIONS](docs/OWNER_ACTIONS.md), строка 14); код сайта для него — в коммите `4c9510a1`.

Не мешает ли базе новый таймер, видно по её же ежеминутной задаче: обычно `purge_expired_holds` идёт 6–13 мс.

```sql
select date_trunc('hour', d.start_time at time zone 'Asia/Bishkek') as hour, count(*) as runs,
       round(percentile_cont(0.5) within group (order by extract(epoch from d.end_time - d.start_time) * 1000)) as usual_ms
  from cron.job_run_details d join cron.job j on j.jobid = d.jobid
 where j.jobname = 'purge_expired_holds' and d.status = 'succeeded'
 group by 1 order by 1 desc limit 48;
```

## Авторизация и журнал выполнения

Все handlers используют [общий guard](apps/web/src/lib/cronAuthorization.ts): точный `Authorization: Bearer <secret>`, сравнение без зависимости времени от содержимого, отсутствующий/пустой/окружённый пробелами secret отклоняется до доступа к БД. Приложение поддерживает `CRON_SECRET || VERCEL_CRON_SECRET`; для автоматического заголовка Vercel задавайте **CRON_SECRET**, без пробелов, случайное значение минимум 16 символов. После изменения переменной требуется новый deployment; значение в документах и логах не сохраняют. [Настройка Vercel](https://vercel.com/docs/schedules/cron-jobs/manage-cron-jobs).

После авторизации [tracking](apps/web/src/lib/cronExecutionTracking.ts) записывает начало, затем результат в БД. [Миграция журнала](supabase/migrations/20261110113500_cron_execution_tracking.sql) предоставляет только серверные RPC; прямой DML закрыт. Запись начала идемпотентна по id: при сбое или таймауте (3 с) она повторяется один раз с тем же id; если и повтор не подтвердился, ответ 503 без выполнения работы, а строка, которая могла успеть записаться, сразу закрывается как failed с кодом `tracking_start_unconfirmed`. Сбой записи результата даёт 503 с неопределённым подтверждением: работа могла завершиться, поэтому handler не вызывает её повторно. Успех требует HTTP 2xx и верхнего `ok:true`; бизнесовые детали результата проверяются отдельно.

Каждый запуск имеет UUID. Журнал хранит имя задания, время, результат, HTTP status и ограниченный код ошибки; пользовательские payload и секреты не записываются. Повтор записи того же результата идемпотентен. При новом запуске незавершённые записи старше 15 минут помечаются ошибкой, а старые записи старше 30 дней удаляются партиями до 200. Это ограниченная уборка, а не гарантия удаления всего старого хвоста за один запрос.

[Health evaluator](apps/web/src/lib/cronExecutionHealth.ts) различает `healthy`, `running`, `failed`, `stuck`, `overdue`, `unobserved`, `disabled`. Отсутствие наблюдений не означает успех. Пропущенный запуск виден при следующем чтении health; для обнаружения полной остановки приложения нужна внешняя проверка с независимым каналом. Ежедневное письмо само по себе не обеспечивает пятиминутное оповещение. См. [MONITORING_AND_ALERTS](MONITORING_AND_ALERTS.md).

## Работа заданий и ограничения

**Close.** [Сервис](apps/web/src/lib/closeShiftsCronService.ts) забирает до 25 просроченных смен через `SKIP LOCKED`, lease на пять минут и порядок повторных попыток, не позволяющий одной ошибочной старой смене блокировать весь хвост. [SQL snapshot/claim](supabase/migrations/20261110113000_shift_close_backlog.sql) читает полный ledger, ревизию, настройки и часовой пояс. Бюджет обработки — 45 секунд; незапущенные записи освобождаются. `maxDuration` handler — 60 секунд. Ответ содержит `closed`, `total`, `attempted`, `pending`, `hasMore`, `errors`; при ошибках — HTTP 500 с summary. Успешная партия с `hasMore:true` ещё не означает завершения хвоста.

Close использует границу полуночи после даты самой смены и длительность локального дня, включая 23/25 часов при DST. Суммы берутся из ledger; пустой ledger при наличии paid/confirmed bookings требует `needs_review`, без выдуманного дохода. Атомарная команда проверяет ревизию и настройки перед записью финансов и статусов. [Финансовый контракт](docs/api/STAFF_AND_FINANCE.md), [тест конкурентных транзакций](scripts/test-finance-transactions.mjs), [проверка backlog](scripts/test-shift-close-backlog.mjs).

**Analytics.** По умолчанию заново обрабатываются три предыдущие календарные даты; явный диапазон должен быть валидным и не длиннее 366 дней. [SQL aggregation](supabase/migrations/20261110110000_reporting_completeness.sql) считает по всем подходящим строкам, с локальными полуинтервалами суток, атомарно обновляет результат и удаляет устаревшие агрегаты. Лимит строк REST не отсекает исходные данные. Ошибка чтения не заменяется нулём. Длительность больших диапазонов на целевом deployment ещё должна быть измерена; ручной диапазон не является checkpoint-механизмом.

**Ratings.** [Сервис](apps/web/src/lib/recalculateRatingsCronService.ts) выбирает диапазон по последней дате `biz_day_metrics`, с lookback до семи дней. Проверяйте вложенные diagnostics и полноту всех уровней; HTTP успех не доказывает восстановление более давних пропусков.

**Retention.** Очистка, анонимизация и завершение запросов удаления меняют данные. Требуются проверка каждого счётчика и каждого `*_error`, правила хранения и рабочее восстановление: [DATA_RETENTION](DATA_RETENTION.md).

**Notifications.** Worker включается только при `BOOKING_NOTIFICATION_WORKER_ENABLED=true`; до этого handler возвращает `enabled:false` без обращения к БД и провайдерам. Worker обрабатывает волны до двух событий, не более 100 событий за запуск и в пределах 45 секунд; lease — 90 секунд, deadline провайдера — восемь секунд. Один event не забирается повторно в том же запуске. Транзакционный outbox отделяет подтверждение брони от доставки. Проверяйте состояния доставок и dead letters независимо от успешного cron. Неопределённые отправки Telegram/WhatsApp требуют сверки; гарантия exactly-once не заявляется. [Полный контракт уведомлений](apps/web/src/lib/notifications/README.md).

**WhatsApp inbox.** При `WHATSAPP_INBOX_WORKER_ENABLED=true` worker обрабатывает до 20 событий, concurrency 4, бюджет 45 секунд, lease 90 секунд, максимум восемь попыток. Webhook подтверждает приём только после durable записи. Неоднозначная отправка не повторяется автоматически; legacy/expired записи требуют разбора. Ежедневный retention сохраняет tombstones повторов после удаления PII. [API-контракт](docs/api/AUTH_AND_INTEGRATIONS.md).

**Состояние очередей.** [Queue health](apps/web/src/lib/backgroundQueueHealth.ts) читает полные SQL-счётчики. `failed` либо `ambiguous > 0` дают проблему; `due > 0` с возрастом старше 300 секунд — backlog. Счётчики failed/ambiguous могут пересекаться, поэтому в UI показаны отдельно и не складываются. Disabled означает, что данные не запрошены, а не пустую очередь. Ошибка чтения не превращается в healthy.

## Подтверждение выпуска

Для конкретного релиза фиксируют deployment ID, project root и восемь реально зарегистрированных расписаний; наличие файла в Git этого не подтверждает. Затем сверяют наличие конфигурации без публикации значений, начало/завершение запусков в журнале, задержку очереди, результат операций и отсутствие непроверенных ошибок. После пропущенного запуска проверяют `hasMore`, lease и сохранённые результаты, прежде чем повторять финансовую или внешнюю операцию.

Локальные unit/SQL проверки не доказывают работу Vercel scheduler, достаточность ресурсов или доставку получателю. Ручной вызов retention/Close/alerts меняет данные либо отправляет письмо; его не используют как безобидный health probe. Данный документ сам по себе не разрешает deployment, финансовую операцию или внешнюю отправку.

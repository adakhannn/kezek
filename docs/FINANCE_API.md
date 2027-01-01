# Финансовый API: навигация по исходникам

Статус: справочный указатель, частичная сверка 30 октября 2026. Сопровождение: команда разработки финансового модуля. Документ не подтверждает полноту контракта, безопасность развёрнутой БД или успешную приёмку финансовых сценариев.

Основная карта API — [API_DOCUMENTATION.md](../API_DOCUMENTATION.md). Этот указатель помогает найти финансовую цепочку; схемы запроса и ответа следует проверять по выбранному route, HTTP/service-коду и [валидации](../apps/web/src/lib/validation/schemas.ts). Формат ответа формируется [apiErrorHandler](../apps/web/src/lib/apiErrorHandler.ts); примеры старых справочников не заменяют этот код.

## Открытые ограничения

- [ENG-02](ENGINEERING_FINDINGS.md#eng-02-привилегированные-rpc-без-проверки-бизнеса): определения некоторых `SECURITY DEFINER` RPC и grants допускают вызов без проверки бизнеса; фактические ACL сервера не проверены. Проверка контекста в Next.js не доказывает защищённость прямого RPC.
- [ENG-03](ENGINEERING_FINDINGS.md#eng-03-вложенные-booking-id-не-проверяются-при-сохранении-смены): при сохранении позиций проверка целевого сотрудника не распространяется на все вложенные booking ID перед обновлением их статусов через service client.
- [ENG-05](ENGINEERING_FINDINGS.md#eng-05-финансовое-сохранение-и-закрытие-не-защищают-всю-операцию): сохранение состоит из отдельных запросов, часть ошибок только логируется; при закрытии остаётся окно между чтением позиций и блокировкой смены в RPC. Наличие функции с названием `atomic` или `safe` не подтверждает атомарность всей цепочки.

Все три записи остаются OPEN. Редактура этого документа не исправляет доступ, списания или конкурентные изменения. Состояние приёмки и ограничения работы — в [PROJECT_STATUS.md](PROJECT_STATUS.md) и [WEB_AGENT_HANDOFF.md](WEB_AGENT_HANDOFF.md); прежняя кампания закрыта, `kezek` — PAUSED. Документационная задача не запускает запросы к БД или финансовые операции.

## Карта финансовых маршрутов

Назначение в таблице описывает ветки приложения, а не доказанную гарантию доступа. Полные структуры payload намеренно не дублируются.

| Метод и путь | Назначение | Где проверить цепочку |
| --- | --- | --- |
| `GET /api/staff/finance` | Данные смены; ветка сотрудника или владельца при `staffId` | [HTTP](../apps/web/src/lib/staffFinanceHttpService.ts), [контекст и query](../apps/web/src/lib/staffFinanceRouteService.ts) |
| `POST /api/staff/shift/open` | Открытие смены текущего сотрудника | [HTTP](../apps/web/src/lib/staffShiftOpenHttpService.ts), [service](../apps/web/src/lib/staffShiftOpenService.ts) |
| `POST /api/dashboard/staff/[id]/shift/open` | Открытие смены выбранного сотрудника из dashboard | [HTTP](../apps/web/src/lib/dashboardStaffShiftOpenHttpService.ts), [service](../apps/web/src/lib/dashboardStaffShiftOpenService.ts) |
| `POST /api/staff/shift/close` | Закрытие смены текущего сотрудника | [HTTP](../apps/web/src/lib/staffShiftCloseHttpService.ts), [service](../apps/web/src/lib/staffShiftCloseService.ts) |
| `POST /api/dashboard/staff/[id]/shift/close` | Закрытие смены выбранного сотрудника из dashboard | [HTTP](../apps/web/src/lib/dashboardStaffShiftCloseHttpService.ts), [service](../apps/web/src/lib/dashboardStaffShiftCloseService.ts) |
| `POST /api/staff/shift/items` | Сохранение позиций своей смены или выбранного сотрудника | [контекст и schema](../apps/web/src/lib/staffShiftItemsRouteService.ts), [запись и статусы](../apps/web/src/lib/staffShiftItemsService.ts) |
| `GET /api/dashboard/staff/[id]/finance/stats` | Статистика; manager-ветка и отдельная Bearer-ветка для самого сотрудника | [HTTP и выбор ветки](../apps/web/src/lib/staffFinanceStatsHttpService.ts), [период и расчёт](../apps/web/src/lib/staffFinanceStatsService.ts) |
| `GET /api/dashboard/staff/[id]/finance/audit-log` | Аудит финансовых настроек | [HTTP](../apps/web/src/lib/staffFinanceAuditLogHttpService.ts), [service](../apps/web/src/lib/staffFinanceAuditLogService.ts) |
| `POST /api/dashboard/staff-shifts/[id]/update-hours` | Изменение часов закрытой смены | [HTTP и диапазон](../apps/web/src/lib/dashboardStaffShiftUpdateHoursHttpService.ts), [service и статус смены](../apps/web/src/lib/dashboardStaffShiftUpdateHoursService.ts) |
| `GET /api/dashboard/finance/all` | Итоги бизнеса за период: закрытые смены + отдельный блок `preliminary` | [service](../apps/web/src/lib/financeAllDashboardService.ts), [предварительный расчёт](../apps/web/src/lib/finance/openShiftPreview.ts) |
| `GET /api/dashboard/finance/cash-report` | Касса за день по филиалам (владелец) | [service](../apps/web/src/lib/finance/cashReportService.ts), [SQL](../supabase/migrations/20261216090100_finance_cash_report_and_export.sql) |
| `GET /api/dashboard/finance/lines` | Все строки смен за период для CSV (только владелец) | [service](../apps/web/src/lib/finance/cashReportService.ts), [SQL](../supabase/migrations/20261216090100_finance_cash_report_and_export.sql) |
| `GET /api/dashboard/finance/payouts` | Начислено, выплачено и к выплате по мастерам за период (владелец) | [service](../apps/web/src/lib/finance/payoutsService.ts), [SQL](../supabase/migrations/20261218090000_staff_payouts.sql) |
| `GET /api/dashboard/staff/[id]/payouts` | Выплаты и итоги одного мастера (владелец) | [service](../apps/web/src/lib/finance/payoutsService.ts), [SQL](../supabase/migrations/20261218090000_staff_payouts.sql) |
| `POST /api/dashboard/staff/[id]/payouts` | Записать выплату, аванс или корректировку (владелец, журнал только дополняется) | [service](../apps/web/src/lib/finance/payoutsService.ts), [SQL](../supabase/migrations/20261218090000_staff_payouts.sql) |
| `GET /api/staff/payouts` | Свои «Выплачено» и «К выплате» (мастер) | [service](../apps/web/src/lib/finance/payoutsService.ts), [SQL](../supabase/migrations/20261218090000_staff_payouts.sql) |
| `GET /api/dashboard/finance/packages` | Продажи пакетов, списания визитов и аванс по пакетам за период (владелец) | [service](../apps/web/src/lib/finance/visitPackageFinanceService.ts), [SQL](../supabase/migrations/20261219090000_visit_package_prepayment.sql) |
| `GET /api/dashboard/finance/certificates` | Сертификаты за период: продажи, возвраты, списания, остаток (владелец) | [HTTP](../apps/web/src/lib/giftCertificatesHttp.ts), [SQL](../supabase/migrations/20261231930000_gift_certificates.sql) |
| `POST /api/staff/shift/certificate` | Поставить сертификат на строку открытой смены или снять | [HTTP](../apps/web/src/lib/giftCertificatesHttp.ts), [SQL](../supabase/migrations/20261231930000_gift_certificates.sql) |
| `POST /api/dashboard/visit-packages/uses/[id]/revert` | Отмена ошибочного списания визита с причиной (владелец) | [service](../apps/web/src/lib/finance/visitPackageFinanceService.ts), [SQL](../supabase/migrations/20261219090000_visit_package_prepayment.sql) |

## Волна 2a (2026-12-16): строки смены, условия, касса

Правила — [FINANCE_RULES.md](FINANCE_RULES.md); контракты маршрутов — [STAFF_AND_FINANCE.md](api/STAFF_AND_FINANCE.md). Миграции: [20261216090000_finance_lines_and_frozen_terms.sql](../supabase/migrations/20261216090000_finance_lines_and_frozen_terms.sql), [20261216090100_finance_cash_report_and_export.sql](../supabase/migrations/20261216090100_finance_cash_report_and_export.sql).

- **Строка смены** (`staff_shift_items`): `payment_method` (`cash` | `card` | `transfer` | `package`, по умолчанию `cash`), `tip_amount` (чаевые, 100% мастеру, вне оборота и процента), `discount_amount` (скидка акции или пакета от каталожной цены записи, её оплачивает салон; считает SQL при сохранении). В API строки — `paymentMethod`, `tipAmount`, `discountAmount`.
- **Доля мастера** = round((сумма + скидка) × процент мастера / (процент мастера + процент салона)) до тыйына, половина вверх; одинаково в SQL, [core-domain](../packages/core-domain/src/finance/shares.ts) и на сайте. Доля салона = сумма − доля мастера + расходники и **может быть отрицательной** (бесплатный визит по акции, доплата до минимума). Мастер + салон = оборот + расходники. Доплата до минимума показывается отдельной строкой «Доплата до минимума (из кассы салона)».
- **Условия смены** (процент, ставка) фиксируются при открытии (`staff_shifts.terms_frozen_at`); сохранение, закрытие и повторное закрытие берут их из смены, а не из текущей карточки мастера.
- **Забытая смена**: cron закрывает её временем окончания по графику, иначе концом последней записи или строки, но не позже конца дня; ставит `staff_shifts.auto_closed = true`. Владелец и мастер видят «Закрыта автоматически — проверьте часы»; исправление часов снимает флаг. Если цена записи изменилась (`SHIFT_PRICING_CHANGED`), cron пересохраняет строки от имени владельца со свежей ценой и повторяет закрытие один раз; без владельца смена пропускается с причиной в логе.
- **Строка с записью** после сохранения не удаляется и не перепривязывается (SQL `SHIFT_BOOKING_ROW_LOCKED`, HTTP 409); на сайте выбор записи у такой строки заблокирован.
- **Отчёты за период**: итоги — только закрытые смены; открытые — отдельный блок `preliminary` («предварительно»).
- **Касса за день** и **CSV строк смен** — см. маршруты выше. Деньги в CSV — `formatMoneyPlain` (тыйыны, без `toFixed`), CSV строит общий `toCsv`.
- **Мобильное приложение**: новые поля строк приходят в `GET /api/staff/finance` (`today.items[]`), отправляются в `POST /api/staff/shift/items` (`paymentMethod`, `tipAmount`) и возвращаются в его ответе; `bookings[]` содержит `catalog_amount`, `bookings[].services` — `service_id`, `price_from`, `price_to`. Все изменения добавочные: старый клиент без новых полей работает, строки сохраняются как `cash` без чаевых.

## Волна 2b (2026-12-18): выплаты мастерам, пакеты как предоплата

Миграция [20261218090000_staff_payouts.sql](../supabase/migrations/20261218090000_staff_payouts.sql), контракты — [STAFF_AND_FINANCE.md](api/STAFF_AND_FINANCE.md).

- **Журнал выплат** (`staff_payouts`): вид `payout` | `advance` | `correction`, сумма (у корректировки может быть отрицательной, причина обязательна), способ `cash` | `card` | `transfer`, `paid_at`, кто записал. Записи не изменяются и не удаляются (триггер `PAYOUT_APPEND_ONLY`); ошибку исправляют корректировкой. Пишет только владелец через сервер; мастер читает только свои.
- **Начислено** = доля мастера + чаевые закрытых смен периода; **выплачено** — сумма записей периода; **к выплате за период** = начислено − выплачено; **остаток** (`outstanding`) — всё начисленное минус всё выплаченное по конец периода; сайт показывает его как «К выплате».
- **Касса за день**: `cashPayouts` — наличные выплаты дня филиала, `expectedCash = cash - cashPayouts`.
- **Пакеты как предоплата** ([20261219090000](../supabase/migrations/20261219090000_visit_package_prepayment.sql)): у плана есть необязательная цена `price`. Продажа плана с ценой хранит цену продажи, способ оплаты, кто продал, филиал и имя клиента; она попадает в «Продажи пакетов» в день продажи (наличные — в кассу дня), а не в оборот услуг. Визит такого пакета стоит цена / число визитов (до тыйына, последний визит берёт остаток): это оборот строки смены со способом оплаты «пакет» без скидки, мастер получает свой процент от него. «Аванс по пакетам (остаток)» — цена продажи минус стоимость списанных визитов у действующих пакетов. План без цены остаётся скидочной картой, как раньше. Владелец может отменить ошибочное списание с причиной (кроме визита в закрытой смене); запись об отмене сохраняется. История продаж и списаний не удаляется вместе с записью клиента или аккаунтом.
- **Письмо о закрытии смены** идёт через `shift_notification_outbox` с повторами ([20261217090000](../supabase/migrations/20261217090000_shift_notification_outbox.sql)), см. [notifications README](../apps/web/src/lib/notifications/README.md).

## Уточнения к прежней редакции

- `saveShiftItemsSchema` включает `items`, необязательные `staffId` и `shiftDate`. `closeShiftSchema` — строгая схема с `items`, `totalAmount`, `consumablesAmount` и дополнительным условием наличия данных. Формулировка «и т.д.» не описывает её контракт; актуальные поля и ограничения находятся в [schemas.ts](../apps/web/src/lib/validation/schemas.ts).
- Для финансовой статистики утверждение «только владелец» неполно: [HTTP service](../apps/web/src/lib/staffFinanceStatsHttpService.ts) содержит Bearer-ветку сотрудника с проверкой собственного ID. Её наличие не означает, что все негативные проверки доступа пройдены.
- Универсального правила «все dashboard routes возвращают 404 при чужом объекте» здесь нет. Например, Bearer-ветка статистики возвращает 403 при несовпадении staff ID. Проверять код ответа нужно по конкретному обработчику.
- Для `update-hours` прежнее описание диапазона 0–24 не совпадает с [HTTP-валидацией](../apps/web/src/lib/dashboardStaffShiftUpdateHoursHttpService.ts), допускающей 0–48. При этом [миграция CHECK](../supabase/migrations_archive/20260213000000_add_shift_constraints_and_transactions.sql) задаёт 0–24. Это расхождение исходников; фактическая запись значений выше 24 в удалённой БД не проверялась. Документ не объявляет ни один из диапазонов согласованным сквозным контрактом.

Связанные источники: [финансовые типы](../apps/web/src/lib/finance/types.ts), [общая финансовая логика](../packages/core-domain/src/finance/index.ts), [миграции и неизвестное состояние сервера](../supabase/README.md). Для новой проверки сначала выбираются точный сценарий, разрешённая среда и независимый ожидаемый результат.

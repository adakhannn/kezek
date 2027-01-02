# API сотрудников, смен и финансов

Статус: справочник реализации по исходникам. Статическая сверка: **1 ноября 2026**. Ответственная роль за актуальность: разработчик API сотрудников и финансов. Здесь разобраны 28 сочетаний метода и пути из прежних разделов «Сотрудники» и «Дашборд» общей API-документации и три JSON-чтения раздела сотрудников для приложения (26 ноября 2026). Контракты Save/Close/Open обновлены 10 ноября 2026 по локальному исправлению; остальные даты сверки указаны в разделах.

Сверены route, HTTP-обработчики, сервисы, используемые схемы и отдельные определения SQL. Для пакета смен 10 ноября выполнены локальные unit/API-тесты и [транзакционные проверки](../../scripts/test-finance-transactions.mjs) в одноразовом PostgreSQL 16 на синтетических данных без сети. Live HTTP/удалённая БД не использовались; deployment миграций, фактические RLS/ACL окружения, полнота реальных данных и предел нагрузки не подтверждены. Открытые риски — [ENGINEERING_FINDINGS](../ENGINEERING_FINDINGS.md); актуальное состояние — [PROJECT_STATUS](../PROJECT_STATUS.md). WEB-кампания остаётся закрытой, автоматизация PAUSED; правила дальнейшей проверки — [handoff](../WEB_AGENT_HANDOFF.md).

Навигация: [API-карта](../../API_DOCUMENTATION.md), [общий индекс](../README.md), [финансовый указатель](../FINANCE_API.md).

## Содержание

- [Общие правила чтения контракта](#общие-правила-чтения-контракта)
- [Смены и рабочее место сотрудника](#смены-и-рабочее-место-сотрудника): open, finance, close, items, today
- [Управление сотрудниками](#управление-сотрудниками): create, update, delete, restore, dismiss, transfer, create-from-user, приглашения в команду (в том числе уведомление и отмена бизнесом), старый update, JSON-чтения раздела для приложения, avatar
- [Финансовый дашборд](#финансовый-дашборд): общая статистика, данные сотрудника, детальная статистика
- [Акции филиала](#акции-филиала): create, list, update, delete
- [Управление сменами из дашборда](#управление-сменами-из-дашборда): open, update-hours
- [Живая очередь мастера](#живая-очередь-мастера): queue, call-next, call, start, done, skip

## Общие правила чтения контракта

**Ответы.** Если ниже указано «`data` содержит …», полный успешный ответ — HTTP 200 с `ok: true` и этим полем `data`. Без данных ответ — только `{"ok":true}`. Ошибки HTTP/service обычно имеют `ok: false`, строковый `error`, необязательные `message` и `details`. Не следует выводить HTTP-статус только из `error`: например, закрытие смены возвращает `409 / validation`. Источник: [apiErrorHandler](../../apps/web/src/lib/apiErrorHandler.ts).

**Авторизация.** Названия контекстов ниже обозначают конкретную цепочку кода:

| Контекст | Что делает реализация |
| --- | --- |
| Staff request | `getStaffContextForRequest`: Bearer-токен при подходящем `Authorization`, иначе cookie-сессия; действует от одной активной карточки staff пользователя: из заголовка `X-Kezek-Staff-Id`, иначе (только cookie-сессия) запомненной, иначе единственной |
| Staff cookie | `getStaffContext`: серверная cookie-сессия и та же выборка карточки (заголовок, cookie `kezek_staff_id`, единственная); request Bearer этой веткой не читается |
| Manager direct | `getBizContextForManagers`: cookie-сессия и выбранный бизнес через resolver прав управления; тело запроса не выбирает `bizId` |
| Manager wrapper | `withManagerContext`: тот же resolver; `NOT_AUTHENTICATED` преобразуется в 401, прочие `BizAccessError` — в 403 |
| Manager + staff | `withManagerAndStaffContext`: manager wrapper, UUID пути и проверка staff.biz_id; отсутствие/ошибка чтения/другой бизнес возвращают 404 |

Resolver управления открывает бизнес владельцу (`owner_id`), совладельцу (роль `owner`) и администратору платформы ([порядок](../BIZ_CONTEXT_RESOLVER_ADR.md#2-приоритеты-выбора-бизнеса)); это не обещание одинакового допуска для всех маршрутов: отдельные сервисы выполняют дополнительные проверки. Получение staff-контекста также пытается добавить отсутствующую роль staff, поэтому даже GET может иметь такой побочный эффект. Источники: [authBiz](../../apps/web/src/lib/authBiz.ts), [staffRoleSync](../../apps/web/src/lib/staffRoleSync.ts), [requestAuthContext](../../apps/web/src/lib/requestAuthContext.ts), [bizContextResolver](../../apps/web/src/lib/bizContextResolver.ts), [manager wrapper](../../apps/web/src/lib/withManagerContext.ts), [manager + staff](../../apps/web/src/lib/withManagerAndStaffContext.ts).

**Карточка сотрудника (ARCH-02).** Человек может быть активным мастером в нескольких бизнесах — одна карточка staff на бизнес. Запрос действует ровно от одной: явная карточка (заголовок `X-Kezek-Staff-Id` или id в пути статистики; оба сразу должны совпасть) обязана быть активной карточкой вызывающего и никогда не подменяется; без неё — запомненная веб-кабинетом ([POST /api/me/current-staff](BUSINESS_WORKFLOWS.md#post-apimecurrent-staff), только cookie-сессия), иначе единственная. Ответы: несколько карточек без выбора — `400 / validation`, `details: { code: "STAFF_SELECTION_REQUIRED", options: [{ staffId, bizId }] }` (400, а не 409: mobile откладывает каждый 409 на ручной разбор); нет активной карточки — `403 / forbidden`, `details.code = NO_STAFF_RECORD`; чужая, неактивная или некорректная явная карточка — `403`, `NO_STAFF_ACCESS`; сбой чтения карточек — 500. Сотрудник с одной карточкой и запросы без заголовка (старые сборки mobile) работают как раньше. Веб-кабинет и mobile отправляют карточку на экране с каждым staff-запросом. Источники: [staffRoleSync](../../apps/web/src/lib/staffRoleSync.ts), [правило выбора](../../packages/core-domain/src/staff/selection.ts).

**Запись в двух местах.** Карточки с одним `user_id` — один человек: запись или действующее удержание в одном бизнесе закрывает это время в другом ([20270102120000](../../supabase/migrations/20270102120000_master_in_two_businesses.sql)). Свободное время, перенос и живая очередь его обходят, а запись поверх отклоняет триггер `check_master_elsewhere` с обычным «время занято» (`23P01`): ни клиента, ни названия другого бизнеса отказ не раскрывает. Карточки без аккаунта между собой не связаны, одинаковое имя ничего не значит. Закрывается только время записей: рабочие дни и дорога между местами остаются на графиках, каждый бизнес ведёт свой. Владелец видит такое время в своём дне как «Занят в другом месте»: RPC `staff_elsewhere_times` отдаёт управляющим бизнесом только мастера, начало и конец, не больше двух дней за вопрос, со вчерашнего дня до конца срока записи и только внутри рабочих часов мастера в этом бизнесе ([20270102130000](../../supabase/migrations/20270102130000_review_at_the_visit_and_busy_elsewhere.sql)); на планшете для клиентов это просто занятое время.

**Ошибки исключений.** У manager direct и старых staff-cookie обработчиков внешняя `withErrorHandler` классифицирует исключения по тексту. `UNAUTHORIZED` даёт 401; отказы карточки сотрудника (`STAFF_SELECTION_REQUIRED`, `NO_STAFF_RECORD`, `NO_STAFF_ACCESS`) обрабатываются первыми и дают 400/403 как описано выше; `NO_BIZ_ACCESS` даёт 403, `SERVICE_UNAVAILABLE` — 503 (ARCH-05). В разделе endpoint перечислены явные ветки сервиса; к ним добавляется обработка исключений из [apiErrorHandler](../../apps/web/src/lib/apiErrorHandler.ts). Где собственный HTTP catch отличается, это отмечено отдельно. Неверный UUID, проверенный `getRouteParamUuid`, обычно даёт 400 через внешнюю обёртку; `getRouteParamRequired` сам UUID не проверяет. [routeParams](../../apps/web/src/lib/routeParams.ts).

**Limiter.** С 2026-11-10 каждый wrapper имеет явный стабильный routeId и отдельный method budget; query/UUID не создают новый counter. Staff Open/Save/Close и manager Close используют ingress600/min, затем verified user5/30 и business×60 budgets после auth. Отказ429 `rate_limit_exceeded`; missing/error Redis или неподтверждённая trusted-ingress policy —503 `service_unavailable`, до handler. Остальные normal/critical presets относятся к scope конкретного callsite. Детали и границы — [RATE_LIMITING](../../RATE_LIMITING.md).

**Валидация и SQL.** TypeScript `Body` не равнозначен проверке входящего JSON. Строгие схемы отмечены явно. Описанные SQL-ветки — определения в репозитории, не подтверждение их deployment. Наличие manager-контекста или RLS не доказывает атомарность и полную проверку вложенных ID: см. ENG-02/03/05 в [реестре](../ENGINEERING_FINDINGS.md).

## Смены и рабочее место сотрудника
### POST `/api/staff/shift/open`

<!-- api-contract: POST /api/staff/shift/open -->

Первичная сверка 30 октября; RPC Open и локальные SQL-регрессии обновлены 10 ноября 2026.

Открывает смену для сотрудника из `getStaffContextForRequest`. Необязательное JSON-тело `{ lat, lon, accuracy }` — геопозиция телефона: бизнес может разрешать открытие только рядом с филиалом дня (`businesses.shift_open_radius_m`, по умолчанию 300 м, `null` — без проверки; [миграция](../../supabase/migrations/20261208090000_shift_open_near_branch.sql)). Отказы: 403 `shift_too_far` с `details: { distance_m, radius_m }`, 400 `location_required` (нет геопозиции), 400 `location_imprecise` (точность хуже 1 км); погрешность засчитывается до 150 м. Не проверяются: филиал без координат, открытие руководителем за мастера (`/api/dashboard/staff/[id]/shift/open`), повторное открытие. `staffId`, `bizId` и филиал берутся из контекста. Необязательный query `date=YYYY-MM-DD` проверяет день загруженного черновика: он должен совпасть с текущим днём бизнеса, иначе 409. Без date день определяет scoped SQL calendar по businesses.tz. Перед RPC проверяется наличие рабочих часов/выходного дня.

**Rate Limiting:** ingress600/min; после verified staff context — user5/min и business300/min, отдельно от других method/route budgets. [Контракт и503](../../RATE_LIMITING.md).

**Успех:** HTTP 200, обёртка `{ ok: true, data: { shift } }`. `shift` передаётся из результата `open_staff_shift_safe`; отдельных верхнеуровневых `shift_id` и `date` обработчик не создаёт. Уже открытая смена возвращается как успех; повторное открытие закрытой смены разрешено manager и сохраняет исходное opened_at/late, повышая revision. Новая смена создаётся только за business-local today с фактическим временем SQL; future и отсутствующая historical смена дают 409. [Calendar/Open SQL](../../supabase/migrations/20261110114000_finance_calendar.sql) проверяет actor/business/staff/branch, сериализует команды блокировкой staff и пересчитывает затронутые агрегаты при reopen. Прямые authenticated-изменения статуса и финансовых полей запрещены trigger; deployment не подтверждён.

**Установленные ветки ошибок:**

- `400 / validation` — неверная календарная дата, выходной или отсутствие назначенных рабочих часов.
- `403 / forbidden` — SQL отверг actor/scope или попытку staff повторно открыть закрытую смену.
- `409 / validation` — день черновика изменился либо SQL отклонил выбранный день.
- `401 / auth` — исключение контекста классифицировано HTTP-обработчиком как ошибка авторизации.
- `400 / validation` с `details.code = STAFF_SELECTION_REQUIRED` и `details.options` — сотрудник нескольких бизнесов не выбрал карточку; `403 / forbidden` с `details.code` `NO_STAFF_RECORD` (нет активной карточки) или `NO_STAFF_ACCESS` (карточка из заголовка не его) — см. «Карточка сотрудника».
- `429` — отказ limiter; ответ содержит `retryAfter` и заголовок `Retry-After`.
- `500 / internal` — ошибка RPC, его неуспешный/неполный результат либо другое исключение.

Ошибки HTTP/service-слоя имеют обёртку `{ ok: false, error, message? }`; ответ limiter формируется отдельно. Наличие открытой смены не является подтверждённой причиной `400`, как утверждала прежняя редакция.

Источники: [route](../../apps/web/src/app/api/staff/shift/open/route.ts), [HTTP](../../apps/web/src/lib/staffShiftOpenHttpService.ts), [service](../../apps/web/src/lib/staffShiftOpenService.ts), [обёртки ответов](../../apps/web/src/lib/apiErrorHandler.ts).

---

### GET `/api/staff/finance`

<!-- api-contract: GET /api/staff/finance -->

Сверено по route, HTTP/route-service, query schema и построителю payload 30 октября 2026; runtime-проверка этой редакцией не выполнялась.

Возвращает данные финансового рабочего места. Без `staffId` используется `getStaffContextForRequest`; с `staffId` — `getBizContextForManagers` и проверка принадлежности выбранного сотрудника текущему бизнесу. Это описание кода, а не подтверждение полной изоляции данных; открытые ограничения перечислены в [финансовом указателе](../FINANCE_API.md).

**Query:** строгая `staffFinanceQuerySchema`.

| Поле | Контракт schema/route |
| --- | --- |
| `staffId` | Необязательный UUID; выбирает manager-ветку |
| `date` | Необязательная существующая календарная дата `YYYY-MM-DD`, год 1900–2100; при отсутствии SQL выбирает текущую дату в timezone бизнеса; явная дата передаётся строкой без преобразования через серверный Date |

Неизвестные query-поля отклоняются схемой. В текущем route нет вызова `withRateLimit`; прежнее указание `normal (60 req/min)` для этого endpoint неверно. Внешние ограничения хостинга этой сверкой не установлены.

**Успех:** HTTP 200, `{ ok: true, data: FinanceResponsePayload }`. Полная форма — тип `FinanceResponsePayload` и `buildFinanceResponsePayload` в [shiftDataService.ts](../../apps/web/src/app/staff/finance/services/shiftDataService.ts).

В `data` входят `calendar` (`date`, `todayDate`, `timezone`, UTC `dayStart`/`dayEnd`, `dayHours`), `today`, `bookings`, `services`, `allShifts`, финансовые настройки и текущие расчёты, `isDayOff`, `stats`. Смена и позиции находятся в `data.today`, а не непосредственно в `data.shift`/`data.items`. `today.shift.ledger_revision` и полные items читаются одним invoker SQL JSON-снимком `read_staff_shift_snapshot` под caller RLS, без ограничения REST max_rows; пара shift.id/revision является основой Save/Close. Элементы `today.items` формируются в camelCase: `clientName`, `serviceName`, `serviceAmount`, `consumablesAmount`, `bookingId`, `createdAt` и `id`. Остальные вложенные структуры следует брать из указанного типа, не из старого JSON-примера.

**Строки, записи и смена (волна 2a, 2026-12-16, поля добавлены, старые не менялись):** каждая позиция `today.items[]` дополнительно содержит `discountAmount` (скидка по акции или пакету, её оплачивает салон; доля мастера считается от `serviceAmount + discountAmount`), `tipAmount` (чаевые, 100% мастеру, вне оборота и процента) и `paymentMethod` (`cash` | `card` | `transfer` | `package`, по умолчанию `cash`). `today.shift` дополнительно содержит `discount_amount`, `tips_amount` и `auto_closed` (смену закрыл cron: «Закрыта автоматически — проверьте часы»). Каждая запись `bookings[]` получила `catalog_amount` — каталожную цену всех услуг записи по правилу `private.booking_catalog_amount` (середина `price_from..price_to`, округление до тыйына), а `bookings[].services` — `service_id`, `price_from`, `price_to` первой услуги. Приложению больше не нужно сопоставлять цену по русскому названию услуги. **С 2027-01-02** и `services[]` (услуги мастера) несёт `price_from`, `price_to`: сайт подставляет по ним цену отмеченных услуг, а по `catalog_amount` — цену выбранной записи. Цена строки с акцией или пакетом всё равно задаётся сервером при сохранении. **С 2026-12-10 (акции, R11):** строка смены со скидкой (`discount_amount` > 0) дополнительно несёт `discount_source`: `package` — скидка по карте (пакет без цены продажи), `promotion` — скидка по акции (у записи есть снимок `promotion_applied`). Поле необязательное: его нет у строк без скидки и если записи прочитать не удалось. **С 2026-12-27 (пакеты визитов):** строка с выгодой записи несёт `benefit_kind` (`prepaid` | `discount_card` | `promotion`), `benefit_name`, `benefit_name_ky`, `benefit_name_en` (название плана как продано или акции) для подписи «Скидка по клубной карте «План»» / «Визит по пакету «План»»; каждая строка несёт `package_amount` (оплаченная пакетом часть `service_amount`, иначе 0). В camelCase-позициях `today.items[]` те же поля: `benefitKind`, `benefitName`, `benefitNameKy`, `benefitNameEn`, `packageAmount`; при сохранении они принимаются и игнорируются. Строка предоплаты с другими услугами: `paymentMethod` — способ клиента, `serviceAmount` = визит + остальные услуги, деньги — только `serviceAmount - packageAmount`.

**Установленные ветки ошибок:**

- `400 / validation` — query не соответствует schema.
- `401 / auth` — HTTP catch получил `UNAUTHORIZED` или `NO_BIZ_ACCESS`.
- `400 / validation` с `details.code = STAFF_SELECTION_REQUIRED` и `details.options` — сотрудник нескольких бизнесов не выбрал карточку; `403 / forbidden` с `details.code` `NO_STAFF_RECORD` (нет активной карточки) или `NO_STAFF_ACCESS` (карточка из заголовка не его) — см. «Карточка сотрудника».
- `404 / not_found` — в manager-ветке сотрудник не найден, его бизнес не совпал с контекстом либо запрос проверки сотрудника вернул ошибку.
- `500 / internal` — другое исключение в цепочке.

Обёртка ошибок: `{ ok: false, error, message? }`. Универсальное обещание `403` для чужого сотрудника из прежнего описания не соответствует указанной manager-ветке.

Источники: [route](../../apps/web/src/app/api/staff/finance/route.ts), [HTTP](../../apps/web/src/lib/staffFinanceHttpService.ts), [route service](../../apps/web/src/lib/staffFinanceRouteService.ts), [schema](../../apps/web/src/lib/validation/schemas.ts), [обёртки ответов](../../apps/web/src/lib/apiErrorHandler.ts).

---

> **Раздел «Финансы» выключен владельцем** ([BUSINESS_SECTIONS](../BUSINESS_SECTIONS.md#финансы-выключены)). Открыть или переоткрыть смену, изменить часы или итог закрытой, записать новую выплату (повтор сохранённой с тем же ключом отвечает как раньше) — 409 `section_off`, `details: { section: "finance" }`, ничего не меняется. Решает база (триггеры `enforce_finance_on_*`, `SECTION_OFF`), поэтому одинаково для сайта, приложения и старых версий. Чтение прежних периодов работает.

### GET `/api/staff/payouts`

<!-- api-contract: GET /api/staff/payouts -->

Собственные выплаты вошедшего мастера за период (с 2026-12-18): «Выплачено» и «К выплате» на сайте и в приложении. Доступ — staff context (cookie или Bearer; карточка мастера выбирается как в других `/api/staff/*`), SQL `read_staff_payouts` дополнительно проверяет, что `staff.user_id` — это вошедший пользователь. Query — строгая `staffPayoutsQuerySchema` (`dateFrom`, `dateTo`, не больше 366 дней); `staffId` в query не принимается.

Успех — `data` той же формы, что у `GET /api/dashboard/staff/[id]/payouts`. «К выплате» — `totals.outstanding` (всё начисленное минус всё выплаченное по `dateTo`); за «всё время» приложение и сайт передают `dateFrom = dateTo = сегодня` и показывают только его. Ошибки: 400; 401/403 от staff context; 500 «Не удалось получить выплаты». Источники: [route](../../apps/web/src/app/api/staff/payouts/route.ts), [service](../../apps/web/src/lib/finance/payoutsService.ts).

---

### POST `/api/staff/shift/close`

<!-- api-contract: POST /api/staff/shift/close -->

Первичная сверка 30 октября; атомарная команда Close и локальные API/SQL-регрессии обновлены 10 ноября 2026.

Закрывает смену expectedShiftId сотрудника из `getStaffContextForRequest`; persisted shift_date определяет её финансовый день. Выбранный сотрудник или дата из query/body этим обработчиком не принимаются. После закрытия живая очередь мастера за этот день закрывается (`walk_in_close_staff_day`: ожидающие — «Отменено», клиентам сообщение); сбой этого шага не отменяет закрытие смены, очередь закроет cron.

**Rate Limiting:** ingress600/min; после verified staff context — user5/min и business300/min. [Контракт и503](../../RATE_LIMITING.md).

**Body:** строгая `closeShiftSchema`.

| Поле | Контракт schema |
| --- | --- |
| `expectedShiftId` | Обязательный UUID смены из прочитанного снимка |
| `expectedRevision` | Обязательное целое 0…Number.MAX_SAFE_INTEGER из `shift.ledger_revision` того же снимка |
| `items` | Необязательный массив `shiftItemSchema`, максимум 1000 позиций |
| `totalAmount` | Необязательное неотрицательное число |
| `consumablesAmount` | Необязательное неотрицательное число |

Схема требует непустой `items` либо присутствующий `totalAmount` (включая 0). Другие поля, в том числе прежний пример `hoursWorked`, отклоняются. Поля отдельной позиции и ограничения описаны в [schemas.ts](../../apps/web/src/lib/validation/schemas.ts).

Закрытие проверяет идентичность и версию исходного клиентского снимка, затем сравнивает сохранённые позиции с присланным финансовым снимком через [matchesSavedShiftLedger](../../apps/web/src/lib/staffShift/savedLedger.ts). Оно не служит сохранением новых клиентов: при несовпадении версии, состава, сумм или связей возвращается 409. Web-клиент последовательно сохраняет изменённый черновик, получает новую revision и только затем вызывает Close. Новые правки во время этого Save отменяют попытку Close, сохраняя черновик; сама Close блокирует поля формы. Если `items` не передан, HTTP-слой передаёт пустой массив; поэтому прохождение schema с одним `totalAmount` не гарантирует закрытие смены с сохранёнными позициями.

**Успех:** HTTP 200, `{ ok: true, data: { shift } }`; форма строки смены определяется `StaffShiftRow` в [service](../../apps/web/src/lib/staffShiftCloseService.ts) и результатом RPC. Верхнеуровневого `shift` без `data` этот обработчик не возвращает.

**Установленные ветки ошибок:**

- `400 / validation` — неверный JSON/schema, выбранная expectedShiftId смена не найдена либо SQL отверг входные данные. Уже закрытая смена возвращается как идемпотентный успех.
- `401 / auth` — исключение классифицировано HTTP catch как ошибка авторизации.
- `400 / validation` с `details.code = STAFF_SELECTION_REQUIRED` и `details.options` — сотрудник нескольких бизнесов не выбрал карточку; `403 / forbidden` с `details.code` `NO_STAFF_RECORD` (нет активной карточки) или `NO_STAFF_ACCESS` (карточка из заголовка не его) — см. «Карточка сотрудника».
- `403 / forbidden` — SQL отверг actor/business/staff или вложенную связь.
- `409 / validation` — идентичность смены, версия исходного черновика, снимок позиций, настройки или применённая цена изменились; черновик нельзя автоматически отправлять со свежей версией.
- `409 / validation` «Цена по записи изменилась — проверьте сумму и закройте снова.» (с 2026-12-20) — SQL отказал с `SHIFT_PRICING_CHANGED` (пакет или акция записи изменились после сохранения). Сервер сразу пересохраняет сохранённые строки смены (`save_staff_shift_command` с той же версией), поэтому после перечитывания смены клиент видит новые цены и новую `ledger_revision`; сбой пересохранения только логируется. Так же ведёт себя `POST /api/dashboard/staff/[id]/shift/close`.
- `429` — отказ limiter с `retryAfter` и `Retry-After`.
- `503 / service_unavailable` — смену держит другая команда, и закрытие не дождалось блокировки (`lock_timeout` 2 с, `statement_timeout` 10 с; SQL 55P03/57014). Ничего не записано, тот же запрос можно повторить.
- `500 / internal` — ошибка загрузки, непредвиденная ошибка RPC/агрегатов или неполный результат команды.

Обёртка ошибок: `{ ok: false, error, message? }`. Backend сверяет клиентские expectedShiftId/revision с прочитанной сменой, считает предварительные суммы общим core-domain и вызывает service-only `close_staff_shift_command` с actor, той же клиентской revision и настройками. Доли, минимум и доплату команда считает сама ([private.shift_money](../../supabase/migrations/20261231560000_shift_money_one_formula.sql)); присланные доли не сохраняются. Команда блокирует staff/shift/bookings, проверяет revision/настройки/суммы ledger и в одной транзакции обновляет attendance, пакет/акцию, смену и агрегаты. Отсутствующие hold переводятся в no_show; отсутствующие confirmed не меняются. Ошибка любого шага откатывает команду. Уведомление выполняется после commit, его ошибка логируется и не превращает commit в HTTP-ошибку; доставка не гарантируется. Повторное закрытие не начисляет пакет/агрегаты повторно. [Команда и DML-guards](../../supabase/migrations/20261109091100_atomic_shift_commands.sql), [tenant/package guards](../../supabase/migrations/20261109090100_tenant_finance_rpc_guards.sql), [адаптер](../../apps/web/src/lib/staffShift/financeCommand.ts).

При пустом ledger manual API сохраняет прежний ввод totalAmount/consumablesAmount. Смена выбирается по expectedShiftId внутри staff+biz; manager query date, если задан, должен совпасть с её датой. Полный service-only close snapshot содержит revision, ledger, настройки, business timezone и UTC-границы shift_date. Время Close — минимум фактического момента и конца этого локального дня; открытие вне него требует проверки (409). Часы ограничены фактической длиной суток (23/24/25 при DST), без произвольного ограничения всех дат 24 часами. Гарантия считается по этим часам; изменение revision между чтениями даёт 409, без автоматической подмены версии. [Snapshot helper](../../apps/web/src/lib/staffShift/closeSnapshot.ts), [актуальная SQL-миграция](../../supabase/migrations/20261110113000_shift_close_backlog.sql), [DST/backlog SQL-регрессии](../../scripts/test-shift-close-backlog.mjs).

SQL Save/Close и item-trigger сопоставляют дату booking с shift_date в businesses.tz, fallback Asia/Bishkek; новая миграция не означает изменения default-даты каждого Open/Save/клиентского календаря.

Источники: [route](../../apps/web/src/app/api/staff/shift/close/route.ts), [HTTP](../../apps/web/src/lib/staffShiftCloseHttpService.ts), [service](../../apps/web/src/lib/staffShiftCloseService.ts), [обёртки ответов](../../apps/web/src/lib/apiErrorHandler.ts).

---

### POST `/api/staff/shift/items`

<!-- api-contract: POST /api/staff/shift/items -->

Первичная сверка 30 октября; единая команда Save и локальные API/SQL-регрессии обновлены 10 ноября 2026.

Сохраняет позиции смены. Без `staffId` используется контекст сотрудника; с `staffId` — manager-контекст и проверка принадлежности целевого сотрудника бизнесу. В manager-ветке сервис может создать отсутствующую смену на выбранную дату; существующая закрытая смена отклоняется. Это описание текущей цепочки, не полномочие изменять финансовые данные.

**Rate Limiting:** ingress600/min; после verified staff/manager context — user30/min и business1800/min. [Контракт и503](../../RATE_LIMITING.md).

**Body:** строгая `saveShiftItemsSchema`.

| Поле | Контракт schema/route |
| --- | --- |
| `items` | Обязательный массив `shiftItemSchema`, максимум 1000; пустой массив допустим схемой |
| `staffId` | Необязательный UUID, выбирающий manager-ветку |
| `shiftDate` | Необязательная существующая дата `YYYY-MM-DD`, год 1900–2100; без неё SQL использует persisted date указанного expectedShiftId; при null/null — текущий день бизнеса |
| `expectedShiftId` | Обязательный UUID исходной смены; null только когда прочитанный снимок не содержал смены |
| `expectedRevision` | Обязательное целое 0…Number.MAX_SAFE_INTEGER из исходного `shift.ledger_revision`; null только в паре с null expectedShiftId |

Каждая позиция также проверяется строгой схемой. `id` — необязательный UUID или `null`; `clientId` — необязательный UUID черновика; `bookingId` — необязательный UUID или `null`. `clientName` и `serviceName` необязательны, допускают пустую строку/`null`, максимум 200 символов. `serviceAmount` и `consumablesAmount` — числа от 0 до 100 000 000, значение по умолчанию 0. `createdAt` — необязательная строка или `null`. Полный контракт — [shiftItemSchema и saveShiftItemsSchema](../../apps/web/src/lib/validation/schemas.ts); старые требования «имена обязательны / максимум 255 / суммы до 1 000 000» отменены этой сверкой.

**Поля позиции волны 2a (2026-12-16):** `paymentMethod` — необязательно, `cash` | `card` | `transfer` | `package` (без поля — `cash`; `package` сервер ставит сам строке, оплаченной пакетом, и заменяет на `cash` у других строк); `tipAmount` — необязательное число 0…100 000 000; `discountAmount` принимается и игнорируется (скидку считает SQL от цены записи). В ответе `items` сервер возвращает `tipAmount`, `paymentMethod`, `discountAmount`. Сохранённую строку с `bookingId` нельзя удалить или привязать к другой записи: `409 / validation` с сообщением «Строку с записью клиента нельзя удалить или привязать к другой записи после сохранения.» (SQL `SHIFT_BOOKING_ROW_LOCKED`). Условия оплаты (процент, ставка) берутся из смены, где они зафиксированы при открытии, а не из текущей карточки мастера.

**Повторное списание после отмены (с 2026-12-27, S6, [SQL](../../supabase/migrations/20261227090200_visit_package_review_fixes.sql)):** `packageId` — необязательный UUID или `null` в позиции с `bookingId`. После отмены списания визита (`POST /api/dashboard/visit-packages/uses/[id]/revert`) строка остаётся по обычной цене и автоматически с другого пакета не списывается; если в позиции передан `packageId` пакета этого бизнеса, сохранение показывает цену с этим пакетом, а закрытие смены списывает визит с него (если пакет подходит записи; уже отменённый для этой записи пакет не берётся). Без поля сохраняется прежний выбор строки, `null` его снимает; чужой или неверный UUID — 400 `SHIFT_ITEMS_INVALID`. Сайт и приложение пока не показывают выбор пакета — это серверный путь.

**Успех:** HTTP 200, `{ ok: true, data: { shiftId, revision, items } }`. `revision` — фактическая версия после всей транзакции, не обязательно предыдущая + 1. `items` — сохранённые camelCase-позиции с ID и фактическими суммами после пакетов/скидок; их нужно использовать для следующего черновика. Полная строка shift здесь не возвращается.

**Установленные ветки ошибок:**

- `400 / validation` — неверный JSON/schema, нет открытой смены в staff-ветке, повторяющийся bookingId, отменённая связанная бронь либо защитный отказ очистки более 10 позиций.
- `401 / auth` — явная ветка manager-проверки, когда `auth.getUser()` не вернул пользователя.
- `403 / forbidden` — actor/staff/business, ID позиции или вложенная booking не прошли проверку принадлежности смене/бизнесу/сотруднику/дате.
- `409 / validation` — смена закрыта или переданная expectedRevision устарела.
- `429` — отказ limiter с `retryAfter` и `Retry-After`.
- `500 / internal` — прочие ошибки команды, неподтверждённый результат или общий HTTP catch.

HTTP/service-ошибки имеют форму `{ ok: false, error, message? }`. Отказы карточки сотрудника — `400 / validation` с `details.code = STAFF_SELECTION_REQUIRED` и `details.options` — сотрудник нескольких бизнесов не выбрал карточку; `403 / forbidden` с `details.code` `NO_STAFF_RECORD` (нет активной карточки) или `NO_STAFF_ACCESS` (карточка из заголовка не его) — см. «Карточка сотрудника»; прочие исключения из получения контекста попадают в общий catch 500, поэтому эта реализация не гарантирует 401 для каждого auth-сбоя.

Save передаёт все позиции одним RPC `save_staff_shift_command`: проверка actor/вложенных ID, статусы, пакет/акция, замена ledger и итоги входят в одну транзакцию. Максимум 1000 позиций ограничивает команду; отдельного запроса на каждую позицию больше нет. Повтор clientId сохраняет идентичность и created_at; одинаковые walk-in позиции с разными ID остаются разными. Один bookingId разрешён только в одной позиции; отменённая бронь не превращается в paid. Пакет выбирается в бизнесе booking. SQL-ошибка откатывает все эти записи.

**Протокол черновика (10 ноября):** GET finance читает `ledger_revision` и полные связанные items одним SQL JSON-снимком. Save заменяет только указанную пару shiftId/revision; null/null позволяет manager создать отсутствующую смену только за business-local today, но не перезаписать уже созданную конкурентом. Новая [миграция](../../supabase/migrations/20261110100000_finance_draft_revision.sql) возвращает revision и канонические items в той же транзакции; прежний внутренний Save недоступен API-ролям. Прямые INSERT/UPDATE/DELETE позиций от anon/authenticated блокирует invoker-trigger; проверенные SECURITY DEFINER-команды и доверенные серверные writers сохраняют доступ. Web [FinanceDraftSession](../../apps/web/src/app/staff/finance/services/financeDraftSession.ts) последовательно выполняет Save/Close, применяет подтверждённые ID/скидки только к полям без более поздней локальной правки и не заменяет dirty draft при refetch. При 409 или неизвестном исходе сетевого запроса черновик остаётся на экране, автозапись блокируется до явного отказа от черновика и загрузки актуального снимка. Дата входит в состояние черновика: новый бизнес-день при refetch не переносит dirty items, даже если оба снимка без смены. Open/Save/Close и явный reload используют захваченный день; конфликт требует ручной сверки. [Calendar SQL](../../supabase/migrations/20261110114000_finance_calendar.sql) проверяет соответствие explicit date сохранённому shiftId, не создаёт прошлую/будущую смену. Повтор старой Save после commit может получить 409; это не команда с сохранённым idempotency key, автоматического перебазирования нет.

Это изменение обязательного HTTP-контракта: старые клиенты без пары expectedShiftId/expectedRevision получают 400. Обновление клиента/API и применение зависимых миграций нужно согласовать; наличие файлов в репозитории не подтверждает готовность окружения к новому контракту.

[Атомарный Save/Close](../../supabase/migrations/20261109091100_atomic_shift_commands.sql), [tenant/package guards](../../supabase/migrations/20261109090100_tenant_finance_rpc_guards.sql), [воспроизводимый SQL runner](../../scripts/test-finance-transactions.mjs). Перед применением unique-index нужна проверка существующих повторных bookingId; миграция не удаляет/не исправляет данные автоматически. Локальные тесты и синтетическая PostgreSQL не подтверждают применение к рабочей БД или её фактические grants/RLS.

Источники: [route](../../apps/web/src/app/api/staff/shift/items/route.ts), [HTTP](../../apps/web/src/lib/staffShiftItemsHttpService.ts), [route service](../../apps/web/src/lib/staffShiftItemsRouteService.ts), [service](../../apps/web/src/lib/staffShiftItemsService.ts), [обёртки ответов](../../apps/web/src/lib/apiErrorHandler.ts).

## Управление сотрудниками

### POST `/api/staff/create`

<!-- api-contract: POST /api/staff/create -->

| Часть | Контракт |
| --- | --- |
| Доступ | Manager direct; дополнительная проверка роли owner/admin в текущем бизнесе |
| Limiter | `normal` |
| Body | `full_name`, `branch_id`, `is_active`; необязательные `email`, `phone`, `service_ids` (услуги мастера, UUID, до 1000) и `schedule: "branch"` (график как у филиала) |
| Успех | `data`: `id`, `services_linked`, `schedule_initialized`, `schedule_days_created`, `schedule_error` |
| Ошибки | 400 validation при неверном JSON, отсутствии имени/филиала, имени длиннее 100 символов, телефоне не в виде номера, другом значении `service_ids` или `schedule` (до вставки) или ошибке вставки; 403 forbidden при провале дополнительной проверки роли; 500 internal если не получен ID; исключения — по общей обёртке |

Это путь «Добавить мастера по имени» на сайте и в приложении (мастер без аккаунта Kelchi). `Body` — TypeScript-тип, строгой JSON-schema здесь нет. `full_name` обрезается (`trim`) и обязателен, `branch_id` проверяется на truthiness, `is_active` приводится через `!!` (пропуск даёт false). `phone` необязателен: допускаются пробелы, скобки и дефисы, местный номер `0555 123 456` читается как `+996555123456` (как в поиске аккаунта), сохраняется E.164 (`normalizeStaffPhone`); пустой — `null`. Позже такую карточку можно связать с аккаунтом через `create-from-user` с `staff_id` (ниже). Поля `biz_id` и `user_id` из прежнего примера не выбирают бизнес/пользователя: бизнес берётся из контекста. Карточка всегда создаётся без аккаунта (`user_id = null`, API-06): клиентская сессия не может записать `user_id` (`staff_guard_client_write`). Если email или телефон подтвердил ровно один аккаунт (`find_accounts_by_contact`, ARCH-03) и у него нет карточки и ожидающего приглашения в этом бизнесе, ему молча создаётся приглашение в `staff_invitations`; карточка привяжется, только когда человек его примет. Ответ одинаков при любом исходе поиска и не раскрывает, есть ли аккаунт с таким контактом (прежнее поле `user_linked` удалено). Сервис не выполняет отдельную проверку UUID/принадлежности филиала перед вставкой; ограничения БД не заменяют документированную проверку HTTP-слоя.

После вставки отдельно создаётся назначение филиала, при совпадении контакта — приглашение; роль staff при создании не выдаётся. Эти действия не составляют подтверждённую общую транзакцию.

<a id="услуги-и-график-новой-карточки"></a>**Услуги и график новой карточки** (26 декабря 2026, [newCardSetup](../../apps/web/src/lib/newCardSetup.ts)): без `service_ids` и `schedule` мастеру ничего не назначается, как и раньше (прежние сборки приложения задают услуги и график на своих экранах). `service_ids` — услуги филиала карточки; чужие и удалённые id пропускаются, запись в `service_staff`. `schedule: "branch"` — часы филиала становятся обычной неделей мастера с сегодняшнего дня бизнеса (`publish_staff_schedule`, ревизия 0). Карточка к этому моменту уже сохранена, поэтому сбой не отменяет её, а виден в ответе:

- `services_linked` — сколько услуг получила карточка; `null` — записать не удалось;
- `schedule_initialized`, `schedule_days_created` — задана ли неделя и сколько в ней рабочих дней;
- `schedule_error` — `branch_hours_missing` (у филиала нет часов), `failed` или `null`.

Источники: [route](../../apps/web/src/app/api/staff/create/route.ts), [HTTP](../../apps/web/src/lib/staffCreateHttpService.ts), [Body, service и вспомогательные шаги](../../apps/web/src/lib/staffCreateService.ts).

### POST `/api/staff/[id]/update`

<!-- api-contract: POST /api/staff/[id]/update -->

| Часть | Контракт |
| --- | --- |
| Доступ | Manager direct; UUID `id`; проверяется принадлежность сотрудника и целевого филиала текущему бизнесу |
| Limiter | Нет в route |
| Body | `full_name`, `branch_id`, `is_active`; необязательные `email`, `phone`, `percent_master`, `percent_salon`, `hourly_rate`, `walk_in_enabled` |
| Успех | `data: { transferred: boolean }`; строка staff в ответ не включается |
| Ошибки | 400 validation при неверном JSON/имени/филиале/сумме процентов; 403 forbidden при недоступном сотруднике; `is_active: false` у активной карточки: если у человека есть права над бизнесом (owner, admin или назначение в `branch_admins`), — только владелец или супер-админ платформы ([checkStaffRemoval](../../apps/web/src/lib/staffRemovalPolicy.ts)), иначе 403 forbidden с текстом, 503 service_unavailable, если права не удалось прочитать; ошибки записей — 400 internal; исключения — по общей обёртке |

Проверки и преобразования не являются строгой schema:

| Поле | Фактическая обработка |
| --- | --- |
| `full_name` | Должно быть строкой с непустым `trim()`; в payload передаётся исходная строка |
| `branch_id` | Непустая строка; филиал должен быть доступен в бизнесе и активен |
| `email`, `phone` | При пропуске становятся `null` |
| `is_active` | Приведение через `!!`; пропуск становится false |
| `percent_master`, `percent_salon` | Применяются только когда **оба** поля имеют JS-тип number; сумма должна отличаться от 100 не более чем на 0.01. Проверка диапазона каждого 0–100 в этом сервисе отсутствует |
| `hourly_rate` | Если передан, `null`, NaN или значение <= 0 превращаются в `null`; остальные проходят `Number(...)` |
| `walk_in_enabled` | «Принимает живую очередь» ([WALK_IN_QUEUE](../WALK_IN_QUEUE.md) §5). Записывается, только если передан `true` или `false`; установленные версии приложения его не присылают, и значение не меняется |

Сначала обновляются основные поля, затем отдельными запросами выполняются запись аудита финансовых настроек и перенос назначений/основного филиала, если филиал изменился. Ошибка позднего шага не откатывает предыдущие HTTP-запросы к БД. Ошибка вставки аудита не проверяется. При установленном SQL guard explicit scheduling прямое изменение основного филиала может быть отклонено; для перевода существует отдельный endpoint ниже. HTTP 200 не доказывает полноту аудита.

Источники: [route](../../apps/web/src/app/api/staff/[id]/update/route.ts), [HTTP](../../apps/web/src/lib/staffUpdateByIdHttpService.ts), [service и Body](../../apps/web/src/lib/staffUpdateByIdService.ts), [определение guard](../../supabase/migrations_archive/20260918133000_atomic_staff_home_transfer.sql).

### POST `/api/staff/[id]/delete`

<!-- api-contract: POST /api/staff/[id]/delete -->

| Часть | Контракт |
| --- | --- |
| Доступ | Manager direct; UUID `id`; сотрудник ищется в бизнесе владельца; активную карточку, если у человека есть права над бизнесом (owner, admin или назначение в `branch_admins`), — только владелец или супер-админ платформы ([checkStaffRemoval](../../apps/web/src/lib/staffRemovalPolicy.ts)) |
| Вход | Только путь; body/query не читаются |
| Limiter | Нет в route |
| Успех | Только `{"ok":true}`; поля `deleted` нет |
| Ошибки | 404 not_found — сотрудника нет в этом бизнесе (`STAFF_NOT_FOUND`); 409 conflict — у сотрудника есть история (`STAFF_HAS_HISTORY`), сообщение советует уволить его; 403 forbidden — удалить этого человека может только владелец; 503 service_unavailable — права не прочитаны; 500 internal без текста БД при прочих ошибках; исключения — по общей обёртке |

Удаление выполняет `delete_staff_without_history` (только service role) одной транзакцией и только для сотрудника без истории: без броней в любом статусе и времени, смен, опубликованных графиков (`staff_schedule_versions`), смен домашнего филиала и финансовых операций. Иначе ничего не меняется. Команда удаляет назначения филиалов (без внешнего ключа) и строку staff; связи с услугами, отпуска, дневные метрики и аудит настроек удаляются каскадом. У связанного пользователя снимаются роли staff и admin и назначения администратором филиалов этого бизнеса (у владельца — только staff). Роль client добавляется, если аккаунту можно назначать роли (не заблокирован, нет незавершённой команды жизненного цикла) (ENG-69).

Источники: [route](../../apps/web/src/app/api/staff/[id]/delete/route.ts), [HTTP](../../apps/web/src/lib/staffDeleteHttpService.ts), [service](../../apps/web/src/lib/staffDeleteService.ts).

### POST `/api/staff/[id]/restore`

<!-- api-contract: POST /api/staff/[id]/restore -->

| Часть | Контракт |
| --- | --- |
| Доступ | Manager direct; ID пути через `getRouteParamRequired`; проверка staff в бизнесе |
| Вход | Body/query не читаются; явной UUID-проверки ID в HTTP нет |
| Limiter | Нет в route |
| Успех | Только `{"ok":true}` |
| Ошибки | 404 not_found при недоступном staff; 400 validation при ошибке активации; 500 internal если не найдена роль staff; исключения — по общей обёртке |

Выставляет `is_active: true`; если staff связан с user, отдельно пытается назначить роль staff. Ошибка upsert роли не проверяется. Активация может уже состояться до последующей ошибки поиска роли; успешный ответ также не доказывает, что роль добавлена. Удалённую строку staff endpoint не создаёт заново.

Источники: [route](../../apps/web/src/app/api/staff/[id]/restore/route.ts), [HTTP](../../apps/web/src/lib/staffRestoreHttpService.ts), [service](../../apps/web/src/lib/staffRestoreService.ts).

### POST `/api/staff/[id]/dismiss`

<!-- api-contract: POST /api/staff/[id]/dismiss -->

| Часть | Контракт |
| --- | --- |
| Доступ | Manager direct; ID пути через `getRouteParamRequired`; проверка staff в бизнесе |
| Вход | Body/query не читаются |
| Limiter | Нет в route |
| Успех | Только `{"ok":true}` |
| Ошибки | 404 not_found при недоступном staff; 403 forbidden — если у человека есть права над бизнесом (owner, admin или назначение в `branch_admins`), — только владелец или супер-админ платформы ([checkStaffRemoval](../../apps/web/src/lib/staffRemovalPolicy.ts)); 503 service_unavailable, если права не удалось прочитать; 409 conflict при будущих неотменённых bookings; 400 validation при ошибках чтения/деактивации/удаления ролей; 500 internal, если не прочитаны роли; исключения — по общей обёртке |

Проверка будущих записей использует `start_at > now` и `status != cancelled`. Затем у связанного user снимаются роль admin этого бизнеса (ошибка здесь ничего не меняет, увольнение повторяют), ставится `is_active: false`, снимается роль staff и добавляется client; результат последнего upsert не проверяется. Роль owner и `businesses.owner_id` не трогаются никогда: владелец, уволивший свою карточку мастера, остаётся владельцем.

Вместе с карточкой база сама убирает назначения администратором филиалов и роли staff и admin, а у владельца только staff (триггер `staff_rights_follow_card`, [20261231270000](../../supabase/migrations/20261231270000_management_rights_follow_owner.sql)): при увольнении, выключении в форме, отвязке аккаунта, удалении и прямом запросе. Другие бизнесы человека не затрагиваются, `/restore` снятые права не возвращает. Увольнение не удаляет строку staff, поэтому восстановление использует `/restore`.

Источники: [route](../../apps/web/src/app/api/staff/[id]/dismiss/route.ts), [HTTP](../../apps/web/src/lib/staffDismissHttpService.ts), [service](../../apps/web/src/lib/staffDismissService.ts).

### POST `/api/staff/[id]/transfer`

<!-- api-contract: POST /api/staff/[id]/transfer -->

Доступ — Manager direct, limiter — `normal`. Тело JSON; неверный JSON даёт 400 validation. UUID пути, `target_branch_id` и **`expected_branch_id`** обязательны: перевод всегда выполняет одна команда `transfer_staff_home` (ARCH-07). `copy_schedule` не используется. Успех: `data` — ответ RPC: `note: HOME_BRANCH_CHANGED_SCHEDULE_MOVED`, `moved_weeks` (сколько недель сохранено заново в новом филиале), `left_bookings` (`{total, ids}` или null). Если остались записи вне перенесённой недели, к ответу добавляются `details` и `total` в форме [общего списка записей](BUSINESS_WORKFLOWS.md#отказ-графика-из-за-записей) (имена только тех записей, что может открыть руководитель). База до [20261231340000](../../supabase/migrations/20261231340000_schedule_last_save_wins.sql) отвечает `note: HOME_BRANCH_CHANGED_SCHEDULE_PRESERVED` и вместо списка отказывает 409 `SCHEDULE_BOOKING_CONFLICT`.

Коды RPC отображаются следующим образом:

| HTTP | `error` |
| --- | --- |
| 400 | `validation` при входных UUID; `SCHEDULE_INVALID_BRANCH` или `SCHEDULE_SAME_BRANCH` из RPC |
| 403 | `SCHEDULE_FORBIDDEN` |
| 404 | `SCHEDULE_NOT_FOUND` |
| 409 | `SCHEDULE_STALE`, `SCHEDULE_BOOKING_CONFLICT`, `SCHEDULE_FUTURE_ASSIGNMENT` |
| 500 | `internal` для нераспознанной ошибки RPC |

`SCHEDULE_BOOKING_CONFLICT`: Список записей (`details`) и `total` — [общий отказ по записям](BUSINESS_WORKFLOWS.md#отказ-графика-из-за-записей).

Команда блокирует целевой филиал и staff, проверяет ожидаемый основной филиал и будущие назначения; изменение членства, назначения и аудит выполняются внутри неё. С 20261231340000 обычная неделя переезжает: действующая сегодня и каждая запланированная, сохранённая позже неё, сохраняются заново в новом филиале (действующая — с сегодня, запланированная — со своей даты), каждый день обрезается по часам нового филиала (перерывы — по оставшемуся времени), день, когда филиал закрыт, становится выходным. Отдельные дни (`kind = 'day'`) остаются в своём филиале. Записи не трогаются и перевод не останавливают: те, что новый график больше не покрывает, перечисляются в ответе. Такая запись остаётся действительной (её можно завершить, отметить, отменить или перенести на покрытое время), но «В ожидании» вне графика подтвердить нельзя. Прежняя ветка без explicit scheduling меняла назначения и `staff.branch_id` отдельными запросами; БД разрешает менять `staff.branch_id` только внутри команды (`guard_staff_home_change`), поэтому та ветка падала уже после смены назначений. Она удалена вместе с `copy_schedule`. Все режимы также допускают 429 и ошибки общей внешней обёртки.

Источники: [route](../../apps/web/src/app/api/staff/[id]/transfer/route.ts), [HTTP и таблица RPC-ошибок](../../apps/web/src/lib/staffTransferHttpService.ts), [SQL-определение](../../supabase/migrations/20261231340000_schedule_last_save_wins.sql).

### POST `/api/staff/create-from-user`

<!-- api-contract: POST /api/staff/create-from-user -->

| Часть | Контракт |
| --- | --- |
| Доступ | Manager direct; проверяется филиал текущего бизнеса |
| Limiter | `normal` |
| Body | `user_id`, `branch_id`; необязательный `is_active`, по умолчанию true. Строгой schema нет, обязательность проверяется truthiness. Необязательные `service_ids` и `schedule: "branch"` — [услуги и график новой карточки](#услуги-и-график-новой-карточки). С `staff_id` (карточка этого бизнеса без аккаунта) — режим «Связать с аккаунтом»: нужен только `user_id`, новая карточка не создаётся |
| Успех | `message` — «Приглашение отправлено. Сотрудник появится в команде после подтверждения.» (или «Этот пользователь уже в команде бизнеса.»); `data`: `id`, `staff_id`, `invitation_id` (null для уже привязанной карточки), `status` (`pending` или `already_staff`), `services_linked`, `schedule_initialized`, `schedule_days_created`, `schedule_error` (услуги и график получает только новая карточка) |
| Ошибки | 400 validation при неверном JSON/отсутствии обязательных полей/ошибке вставки карточки; 403 forbidden при недоступном филиале; 404 not_found если аккаунта с таким id нет; 500 internal при сбое проверки карточек или приглашений, создания приглашения или без ID; исключения — по общей обёртке |

`full_name` из тела не используется: имя новой карточки берётся из профиля, затем из metadata (`full_name`, `fullName`), иначе «Без имени». E-mail именем не становится: его видели бы все, а владелец мог его и не знать (B-106). Пользователь ищется точно по id (`auth.admin.getUserById`, ARCH-03); 404 значит, что аккаунта с таким id нет.

Владелец больше не привязывает аккаунт (API-06): карточка создаётся без `user_id` и без email и телефона аккаунта, а человеку создаётся ожидающее приглашение (`staff_invitations`, `invited_by` — вызывающий). Карточка привязывается и роль staff выдаётся (триггер `staff_ensure_staff_role`), только когда приглашённый примет приглашение в личном кабинете ([ниже](#приглашения-в-команду)). Повторный запрос переиспользует ожидающее приглашение этого человека в бизнесе и его карточку; при гонке лишняя копия карточки удаляется, при сбое создания приглашения новая карточка тоже удаляется. Карточка, уже привязанная к этому аккаунту (поиск по **user_id в бизнесе**), остаётся как есть, приглашение не создаётся (`status: already_staff`). По имени карточка не сопоставляется (ARCH-07): прежде однофамильцу доставалась чужая непривязанная карточка с её бронями и финансами. Сбой этих проверок даёт 500 internal, а не новую запись. Назначение филиала, услуги и график записываются отдельно: ошибка назначения только логируется, про услуги и график говорит ответ.

Режим `staff_id` (связать карточку, добавленную по имени): карточка ищется по `id` и `biz_id`; чужая или уже привязанная — 404 `not_found` («Карточка не найдена или уже связана с аккаунтом»). Аккаунт с карточкой в этом бизнесе — `already_staff`. Ожидающее приглашение этого человека на ту же карточку возвращается повторно; на другую карточку — 409 `conflict`; у карточки уже есть ожидающее приглашение другому человеку — 409 `conflict`. Иначе создаётся обычное приглашение на эту карточку и сообщается приглашённому; привязку делает только `accept_staff_invitation`. Расписание и назначения филиала не меняются (`schedule_initialized: false`).

Источники: [route](../../apps/web/src/app/api/staff/create-from-user/route.ts), [HTTP](../../apps/web/src/lib/staffCreateFromUserHttpService.ts), [service](../../apps/web/src/lib/staffCreateFromUserService.ts), [приглашения](../../apps/web/src/lib/staffInvitationService.ts).

### POST `/api/staff/self`

<!-- api-contract: POST /api/staff/self -->

| Часть | Контракт |
| --- | --- |
| Доступ | `getBizContextForManagers` (cookie или Bearer приложения); только владелец текущего бизнеса (`businesses.owner_id` = вызывающий), иначе 403 `forbidden` |
| Limiter | `normal` |
| Body | Необязательный JSON `{ branch_id, set_up }`: `branch_id` — филиал новой карточки (активный, этого бизнеса); без него — первый активный филиал по `created_at`. `set_up: true` — новая карточка сразу получает все услуги филиала и его часы. Неверный JSON считается пустым телом |
| Успех | `data: { staff_id, status, services_linked, schedule_initialized, schedule_days_created, schedule_error }` ([услуги и график](#услуги-и-график-новой-карточки)), `status`: `created` (новая карточка), `reactivated` (неактивная собственная карточка снова активна), `already_active` (ничего не менялось) |
| Ошибки | 409 `business_mismatch`: необязательный заголовок `X-Kezek-Biz-Id` называет не текущий бизнес (карточка не создаётся); 400 `validation` — нет активного филиала или ошибка записи; 403 `forbidden`; 500 `internal` при сбое чтения; 429 и общая обёртка |

«Я тоже работаю мастером»: карточка `staff` с `user_id` вызывающего пишется service client (клиентская сессия не может записать `user_id`, `staff_guard_client_write`); имя и телефон — из `profiles`, затем из аккаунта. Роль staff выдаёт триггер `staff_ensure_staff_role` (`ON CONFLICT DO NOTHING`, роли не удаляет), поэтому роль owner сохраняется; `user_roles` сервис не пишет. `guard_user_lifecycle_assignment` отклоняет только заблокированные или удаляемые аккаунты, правило одного суперадмина касается только платформенных ролей. Повторный вызов идемпотентен; параллельный (`staff_user_business_unique`) возвращает уже созданную карточку. Создаётся начальное назначение филиала. С `set_up: true` мастер готов к записи после одного нажатия; услуги и график карточки, которая уже была, не меняются. Прежние сборки приложения `set_up` не присылают: там владелец задаёт услуги и неделю сам.

Источники: [route](../../apps/web/src/app/api/staff/self/route.ts), [HTTP](../../apps/web/src/lib/staffSelfCardHttpService.ts), [service](../../apps/web/src/lib/staffSelfCardService.ts).

### Приглашения в команду

Сторона приглашённого (API-06, сверено по исходникам 19 ноября 2026; SQL-набор [test-staff-invitations-isolated](../../scripts/test-staff-invitations-isolated.cjs)). Доступ — Bearer мобильного приложения (C13, 26 ноября 2026; неверный Bearer не переключается на cookie) или cookie-сессия пользователя (401 `auth` без них); данные читает service client, а команды [`accept_staff_invitation` и `decline_staff_invitation`](../../supabase/migrations/20261120090000_staff_invitations.sql) (только service role) сами проверяют, что приглашение адресовано вызывающему. Limiter `normal`. Источники: [routes](../../apps/web/src/app/api/staff-invitations/route.ts), [HTTP](../../apps/web/src/lib/staffInvitationsHttpService.ts), [service](../../apps/web/src/lib/staffInvitationService.ts); блок в кабинете — [StaffInvitationsBlock](../../apps/web/src/app/cabinet/components/StaffInvitationsBlock.tsx) и в приложении — [StaffInvitationsBlock](../../apps/mobile/src/screens/cabinet/StaffInvitationsBlock.tsx).

#### GET `/api/staff-invitations`

<!-- api-contract: GET /api/staff-invitations -->

`data.invitations`: ожидающие приглашения вызывающего, новые первыми: `id`, `biz_id`, `staff_id`, `business_name`, `branch_name`, `created_at`. Приглашение, чья карточка тем временем привязана или перенесена в другой бизнес, не показывается. 500 internal при сбое чтения.

#### POST `/api/staff-invitations/[id]/accept`

<!-- api-contract: POST /api/staff-invitations/[id]/accept -->

Привязывает карточку к аккаунту вызывающего; роль staff выдаёт триггер `staff_ensure_staff_role` (для активной карточки). `data`: `staff_id`, `biz_id`. Ошибки: 404 `not_found` — id не UUID, приглашения нет или оно чужое; 409 `conflict` — уже обработано, карточка изменилась (приглашение при этом отменяется, `cancelled`) или у вызывающего уже есть карточка в этом бизнесе; 500 internal при прочем сбое.

#### POST `/api/staff-invitations/[id]/decline`

<!-- api-contract: POST /api/staff-invitations/[id]/decline -->

Отмечает приглашение `declined`; карточка остаётся непривязанной карточкой бизнеса. Успех — только ok. Ошибки: 404 `not_found` (не UUID, нет или чужое), 409 `conflict` (уже обработано), 500 internal.

#### Уведомление о новом приглашении

Сверено по исходникам 21 ноября 2026, unit-тесты с моками отправителей. Новое приглашение (не переиспользованное ожидающее и не созданное параллельным запросом) из `create-from-user` и `create` сообщается приглашённому: [notifyStaffInvitationCreated](../../apps/web/src/lib/businessRoleApplicationNotificationService.ts) отправляет текст на `profiles.preferred_locale` приглашённого (`NULL` — русский ««Бизнес» (филиал «…») приглашает вас в команду…», FE-10) со ссылкой `{origin}/cabinet` по email и Telegram согласно настройкам профиля. WhatsApp не используется: подходящего утверждённого шаблона нет. Названия бизнеса и филиала (филиал — с фильтром `biz_id`) читает [staffInvitationNotification](../../apps/web/src/lib/staffInvitationNotification.ts); любой сбой поиска или доставки только логируется (`logWarn`) и не меняет ответ создания.

#### POST `/api/staff/[id]/invitation/cancel`

<!-- api-contract: POST /api/staff/[id]/invitation/cancel -->

Сторона бизнеса (API-06, сверено по исходникам 20 ноября 2026, API-тесты с моками). Отменяет всё, что приглашает на эту карточку: приглашение аккаунта и [ссылку](#post-apistaffidinvitationlink) (26 декабря 2026).

| Часть | Контракт |
| --- | --- |
| Доступ | Manager direct (`getBizContextForManagers`); ID пути через `getRouteParamUuid` |
| Вход | Body/query не читаются |
| Limiter | `normal` |
| Успех | `data.invitation_id` — id отменённого приглашения; `null` — была только ссылка |
| Ошибки | 404 `not_found` — «У этого сотрудника нет ожидающего приглашения» (ни приглашения, ни действующей ссылки у этой карточки в текущем бизнесе); 500 internal — «Не удалось отменить приглашение» при сбое обновления; не UUID и ошибки доступа — по общей обёртке |

Service client ставит `status: cancelled` и `decided_at` ожидающему приглашению с фильтрами `biz_id` текущего бизнеса, `staff_id` из пути и `status = pending`, поэтому чужое или уже обработанное приглашение не меняется. Карточка остаётся без аккаунта; её можно удалить или использовать дальше. В списке [/dashboard/staff](../../apps/web/src/app/dashboard/staff/page.tsx) карточки с ожидающим приглашением (тот же service client, фильтр `biz_id`) помечены «Ожидает подтверждения» и имеют кнопку «Отменить приглашение» ([StaffAccess](../../apps/web/src/app/dashboard/staff/StaffAccess.tsx)).

Источники: [route](../../apps/web/src/app/api/staff/[id]/invitation/cancel/route.ts), [HTTP](../../apps/web/src/lib/staffInvitationCancelHttpService.ts), [service](../../apps/web/src/lib/staffInvitationService.ts).

#### POST `/api/staff/[id]/invitation/link`

<!-- api-contract: POST /api/staff/[id]/invitation/link -->

Ссылка, по которой мастер сам забирает свою карточку (26 декабря 2026). Искать его аккаунт не нужно: владелец отправляет ссылку, мастер открывает её, входит и соглашается. Приглашение [найденного аккаунта](#post-apistaffcreate-from-user) остаётся.

| Часть | Контракт |
| --- | --- |
| Доступ | Manager direct (`getBizContextForManagers`); право ещё раз проверяет SQL |
| Вход | Body/query не читаются |
| Limiter | `normal` |
| Успех | `data: { link, expires_at }`: `{origin}/invite#<token>`, один человек, 7 дней. Ссылка есть только в этом ответе: база хранит sha256 токена. Прежняя ссылка карточки перестаёт действовать |
| Ошибки | 403 `forbidden`; 404 `not_found`; 409 `card_linked` (у карточки уже есть аккаунт), `card_closed` (карточка скрыта); 503 `service_unavailable` — занято, повторить |

Источники: [route](../../apps/web/src/app/api/staff/[id]/invitation/link/route.ts), [service](../../apps/web/src/lib/staffInvitationLink.ts), [SQL](../../supabase/migrations/20261231800000_staff_invitation_link.sql), [probe](../../scripts/sql/probe-staff-invitation-link.sql).

#### POST `/api/staff/[id]/account/detach`

<!-- api-contract: POST /api/staff/[id]/account/detach -->

«Отключить аккаунт» на карточке мастера (26 декабря 2026): ссылку мог открыть другой человек, или мастер сменил аккаунт. Карточка, записи, график и выплаты остаются, мастера можно пригласить заново. Раньше такую карточку можно было только уволить, а с будущими записями это запрещено.

| Часть | Контракт |
| --- | --- |
| Доступ | Manager direct (`getBizContextForManagers`); человека с правами на бизнес отключает только владелец (как при [увольнении](#post-apistaffiddismiss)) |
| Вход | Body/query не читаются |
| Limiter | `normal` |
| Успех | `data: { detached: true }`; `{ detached: false }` — у карточки и так нет аккаунта |
| Ошибки | 403 `forbidden`; 404 `not_found` (нет или другого бизнеса); 409 `conflict` — пока владелец решал, карточку забрал другой аккаунт; 503 `service_unavailable` — права не прочитались; 500 `internal` |

Меняется только `staff.user_id`, и только если это всё ещё тот аккаунт, который проверили. Роль мастера, права администратора с ждущими приглашениями, доступ к планшету ресепшена и его открытый рабочий экран снимают в той же транзакции триггеры `staff_rights_follow_card` и `staff_rights_follow_desk`. Использованная ссылка снова не сработает.

Источники: [route](../../apps/web/src/app/api/staff/[id]/account/detach/route.ts), [service](../../apps/web/src/lib/staffAccount.ts), [StaffAccess](../../apps/web/src/app/dashboard/staff/StaffAccess.tsx).

#### POST `/api/staff-invitations/link/preview`

<!-- api-contract: POST /api/staff-invitations/link/preview -->

| Часть | Контракт |
| --- | --- |
| Доступ | сессия приглашённого: cookie или Bearer (401 без неё) |
| Вход | JSON strict `{ token }` из ссылки `/invite#<token>` |
| Limiter | `normal` по адресу и на пользователя |
| Успех | `data: { accepted, business_name, branch_name, staff_name }`; `accepted: true` — этот же человек уже принял. Ничего не меняет |
| Ошибки | 400; 401; 404 `link_invalid`; 409 `link_used`, `link_cancelled` (отменена, заменена новой, карточка скрыта или уже чья-то), `link_expired`, `own_business` (ссылку открыл владелец этого бизнеса), `already_staff` (у человека уже есть карточка в этом бизнесе, скрытая тоже), `account_closing`; 429; 503 |

#### POST `/api/staff-invitations/link/accept`

<!-- api-contract: POST /api/staff-invitations/link/accept -->

Привязывает карточку к аккаунту вызывающего; роль staff выдаёт триггер `staff_ensure_staff_role`, ожидающее приглашение аккаунта на эту карточку отменяется. Вход, успех (`accepted: true`) и ошибки — как у `preview`; второе нажатие того же человека отвечает так же. Страница ссылки (и такая же страница администратора) до нажатия называет аккаунт, который сейчас открыт в браузере, и даёт войти под другим: на общем компьютере карточку мастера не займёт чужой аккаунт.

### Чтения раздела сотрудников для приложения

Сверено по исходникам и API-тестам с моками 26 ноября 2026 ([staff-read.test.ts](../../apps/web/src/__tests__/api/dashboard/staff-read.test.ts)). Три GET отдают в JSON то, что серверные страницы `/dashboard/staff`, `/dashboard/staff/[id]` и `/dashboard/staff/[id]/schedule` читают сами: страницы и маршруты вызывают одни функции [dashboardStaffReadService](../../apps/web/src/lib/dashboardStaffReadService.ts), поэтому сайт и мобильный раздел «Сотрудники» (`apps/mobile/src/screens/manageStaff`) показывают одни данные. Доступ — Manager direct (`getBizContextForManagers`: cookie сайта или Bearer приложения), текущий бизнес; limiter нет. Ошибки доступа — по общей обёртке (401 `auth`, 403 `forbidden`); не-UUID `id` — по общей обёртке. Источники: [routes](../../apps/web/src/app/api/dashboard/staff/route.ts), [HTTP](../../apps/web/src/lib/dashboardStaffReadHttpService.ts).

#### GET `/api/dashboard/staff`

<!-- api-contract: GET /api/dashboard/staff -->

`data`: `rows` (`id`, `full_name`, `is_active`, `branch_id`, `avatar_url`, `branches.name`; сессия владельца, RLS, по имени; с 2026-12-26 ещё `has_services` и `has_schedule`: есть ли у мастера услуга в продаже и неделя с рабочими часами, без них к нему нельзя записаться; [staffReadiness](../../apps/web/src/lib/staffReadiness.ts), `null` — не прочиталось), `pendingInvitationStaffIds` (карточки, где ждут ответа: приглашён аккаунт или сделана ссылка; service client, фильтр `biz_id`; сбой этих чтений только логируется и даёт пустой список), `staffApplications` (`null` — не владелец; `{ pending: null }` — счётчик недоступен) и `business` (`name`, `city`). Ошибка чтения staff — 500 `internal` «Не удалось загрузить данные сотрудника», а не пустая команда (FE-08).

#### GET `/api/dashboard/staff/[id]`

<!-- api-contract: GET /api/dashboard/staff/[id] -->

`data`: `explicitScheduling` (всегда `true`, для установленных сборок приложения), `staff` (через `staff_private_fields`: контакты и условия оплаты), все `branches` бизнеса с `is_active`, `reviews` (до 100 последних броней сотрудника с отзывами, service client с фильтром `biz_id`), `ratingScore`, `ratingWeights` (активный `rating_global_config` или `null`), `workIndexOpen` (аудит P2) — у бизнеса есть активный филиал в городе, где открыт рейтинг ([rankingsOpen](../../apps/web/src/lib/rankings/rankingsOpen.ts): не меньше 10 одобренных бизнесов с отзывами); `false` — блок «Индекс работы» не показывается (и на странице сайта), `walkIn` — `{ accepts }`: «Принимает живую очередь», или `null`, если очередь у бизнеса выключена либо значение не прочиталось: переключатель тогда не показывается. С 2026-12-26: `hasSchedule` (как `has_schedule` в списке) и `access` — «Вход в Kelchi»: `has_account`, `own` (карточка того, кто смотрит), `account` — чей это аккаунт, если не свой: `name` из профиля, `contact` (последние цифры номера, иначе `ai•••@gmail.com`, иначе `Telegram`; может быть `null`) и `administrator` (вместе с карточкой снимутся и его права администратора; id аккаунта не отдаётся, см. [отключение](#post-apistaffidaccountdetach)), `invited` (приглашён аккаунт, ответа нет), `link` (`created_at`, `expires_at` ссылки, которой ещё не воспользовались, или `null`; сама ссылка не хранится, см. [POST /api/staff/[id]/invitation/link](#post-apistaffidinvitationlink)). С 2027-01-02: `qr` — «Показать QR» мастера для приложения, как у [GET /api/staff/qr](#get-apistaffqr). 404 `not_found` «Сотрудник не найден или доступ запрещён» — сотрудник другого бизнеса, отказ функции (42501) или нет строки; 500 `internal` — сбой чтения карточки, филиалов или отзывов.

#### GET `/api/dashboard/staff/[id]/schedule-context`

<!-- api-contract: GET /api/dashboard/staff/[id]/schedule-context -->

`data`: `staff` (`id`, `full_name`, `branch_id`), активные `branches` по имени, `business` (`name`, `city`). `explicitScheduling: true` и `legacy: null` постоянны: по ним установленные сборки приложения открывают редактор опубликованных графиков. 404 `not_found` — сотрудник другого бизнеса или нет строки; 500 `internal` — сбой чтения сотрудника или филиалов.

### GET `/api/staff/qr`

<!-- api-contract: GET /api/staff/qr -->

| Часть | Контракт |
| --- | --- |
| Доступ | Staff cookie или Bearer приложения; карточку называет `X-Kezek-Staff-Id`, иначе запомненная или единственная. Только своя ссылка |
| Limiter | `read` |
| Успех | `data: { qr: { url, name, place } \| null }`: ссылка записи к этому мастеру, его имя и заведение (`place` — `null`, если заведение названо именем мастера). `null` — к мастеру пока нельзя записаться (нет услуг, графика, место не принимает записи, мастер сверх тарифа) или ссылка не прочиталась за 5 секунд: кнопки тогда нет |
| Ошибки | 401/403/400 карточки сотрудника; 429 |

Источники: [route](../../apps/web/src/app/api/staff/qr/route.ts), [masterQr](../../apps/web/src/lib/masterQr.ts).

### POST `/api/staff/avatar/upload`

<!-- api-contract: POST /api/staff/avatar/upload -->

| Часть | Контракт |
| --- | --- |
| Доступ | Staff cookie или Bearer мобильного приложения ([resolveStaffContextForRequest](../../apps/web/src/lib/staffRoleSync.ts)); карточку называет `X-Kezek-Staff-Id`, иначе запомненная (cookie) или единственная; меняется аватар этой карточки |
| Вход | `multipart/form-data`, поле `file` |
| Проверки | Файл присутствует, не более 5 × 1024 × 1024 байт; тип определяется по первым байтам ([imageUpload](../../apps/web/src/lib/imageUpload.ts)): только JPEG, PNG или WebP (SVG, GIF, HTML и прочее отклоняются, заявленный MIME и имя файла не учитываются); размер из заголовка не более 10 000 px по стороне и 60 Мпикс |
| Limiter | `authenticatedIngress` по адресу (600/мин), затем после staff-контекста — на пользователя и бизнес 10 за 10 минут (`checkVerifiedPrincipalRateLimit`; бизнес целиком — 600); 429 `rate_limit_exceeded` |
| Успех | `data: { url: string }`; верхнеуровневого `avatar_url` нет |
| Ошибки | 400 `validation`: «Файл не предоставлен», «Размер файла не должен превышать 5MB», «Подойдёт фото в формате JPEG, PNG или WebP.», «Фото слишком большое: не больше 10 000 пикселей по каждой стороне.»; 500 `internal` «Не удалось сохранить изменения. Попробуйте ещё раз.» при ошибке Storage upload или записи URL (текст ошибки — только в серверном логе); 429; исключения контекста — по общей обёртке |

Проверка заголовка не декодирует изображение целиком. Загружается `avatars/staff-avatars/<случайный UUID>.<jpg|png|webp>` с `upsert: false` и Content-Type определённого типа, строится public URL и записывается staff.avatar_url; только после этого удаляется прежний объект (только путь под `staff-avatars/`). Если URL не записался, новый объект удаляется, прежнее фото остаётся (пакет безопасности 3B). В Storage пишет только сервер сервисной ролью: клиентских политик записи в бакет `avatars` нет (ENG-103), публичный бакет отдаёт файлы по ссылке. Это разные операции; сбой удаления прежнего объекта лишь оставляет неиспользуемый файл (логируется). Возвращённый URL сам по себе не подтверждает доступность объекта через настроенный Storage.

Источники: [route](../../apps/web/src/app/api/staff/avatar/upload/route.ts), [HTTP](../../apps/web/src/lib/staffAvatarUploadHttpService.ts), [service](../../apps/web/src/lib/staffAvatarUploadService.ts).

### POST `/api/staff/avatar/remove`

<!-- api-contract: POST /api/staff/avatar/remove -->

| Часть | Контракт |
| --- | --- |
| Доступ | Staff cookie или Bearer мобильного приложения, карточка — как у upload (`X-Kezek-Staff-Id`); body/query не читаются |
| Limiter | Нет в route |
| Успех | Обычно только `{"ok":true}`; если URL не найден — `data: { message: "Аватарка не найдена" }` |
| Ошибки | 400 validation при ошибке очистки staff.avatar_url; исключения — по общей обёртке |

Ошибка чтения staff отдельно не проверяется и может выглядеть как отсутствие аватара. Ошибка удаления объекта Storage только логируется, после чего URL в staff очищается; 200 не означает, что файл физически удалён.

Источники: [route](../../apps/web/src/app/api/staff/avatar/remove/route.ts), [HTTP](../../apps/web/src/lib/staffAvatarRemoveHttpService.ts), [service](../../apps/web/src/lib/staffAvatarRemoveService.ts).
## Финансовый дашборд

### GET `/api/dashboard/finance/all`

<!-- api-contract: GET /api/dashboard/finance/all -->

Этот маршрут экспортирует обработчик `/api/dashboard/staff/finance/all`. Это **два пути к одной реализации**, а не разные форматы агрегатов. Доступ, вход, ответ, ограничения и ошибки полностью описаны в следующем разделе; limiter отсутствует в обоих route. Источники: [alias route](../../apps/web/src/app/api/dashboard/finance/all/route.ts), [исходный route](../../apps/web/src/app/api/dashboard/staff/finance/all/route.ts).

### GET `/api/dashboard/staff/finance/all`

<!-- api-contract: GET /api/dashboard/staff/finance/all -->

Доступ — Manager wrapper. Данные выбираются для текущего бизнеса. Limiter в route отсутствует. Query проверяется строгой `financeAllQuerySchema`:

| Поле | Допустимое значение |
| --- | --- |
| `period` | `day`, `month` или `year`; по умолчанию `day` |
| `date` | Необязательно: для day — существующая `YYYY-MM-DD`; для month — `YYYY-MM`; для year — `YYYY`. Год 1900–2100. При отсутствии/пустой строке используется today бизнеса из scoped SQL calendar |
| `branchId` | Необязательный UUID; фильтрует staff по текущему `staff.branch_id`, открытые смены — по `shift.branch_id`, передаётся в RPC |

`week`, `start_date`, `end_date` и `branch_id` не являются этим контрактом: неизвестные поля/неподходящий period отклоняются. SQL проверяет принадлежность branchId к bizId до чтения снимка.

Успех — `data` следующей формы; поля таблицы находятся внутри `data`, не в корне ответа:

| Поле | Содержимое |
| --- | --- |
| `period`, `dateFrom`, `dateTo`, `branchId` | Период, включительные границы `YYYY-MM-DD`, фильтр либо null |
| `branches` | Массив `{ id, name }` филиалов текущего бизнеса |
| `staffStats` | Для каждого staff: `staffId`, `staffName`, `isActive`, `shiftsCount`, `openShiftsCount`, `closedShiftsCount`, `totalAmount`, `totalMaster`, `totalSalon`, `totalConsumables`, `totalLateMinutes`, `totalTips`, `totalTopup` (только **закрытые** смены, с 2026-12-16) и `preliminary` |
| `totalStats` | `totalAmount`, `totalMaster`, `totalSalon`, `totalConsumables`, `totalLateMinutes`, `totalTips`, `totalTopup` (закрытые смены), `totalShifts`, `totalOpenShifts`, `totalClosedShifts`, `preliminary` |
| `preliminary` | Открытые смены периода, посчитанные так, будто их закрыли сейчас («предварительно»): `{ shifts, totalAmount, totalMaster, totalSalon, totalConsumables, totalTips, totalTopup, totalLateMinutes }`. В итоги выше не входят: их суммы меняются до закрытия. `totalSalon` может быть отрицательным, когда доплата до минимума больше доли салона |

Пример корректного query: `?period=month&date=2026-10`. Это пример синтаксиса, запрос не выполнялся.

Ошибки: 400 validation для query; 401/403 от manager wrapper; 500 internal при ошибке или неполном RPC-снимке. С 2026-11-10 service-only `read_finance_report_snapshot` возвращает филиалы, staff, агрегаты закрытых смен и полные позиции открытых смен одним SQL-снимком за выбранные день/месяц/год (не более 366 дат). JSON-результат не обрезается PostgREST max_rows. Закрытые суммы берутся из сохранённых итогов (это итоги); открытые с 2026-12-16 идут отдельно в `preliminary` по той же формуле core-domain, что и закрытие, с условиями, зафиксированными при открытии смены. Фильтр филиала сохраняет закрытые суммы сотрудника после его перевода. [Адаптер](../../apps/web/src/lib/finance/reportSnapshot.ts), [SQL и grants](../../supabase/migrations/20261110110000_reporting_completeness.sql). Проверено в mocked tests и изолированном PostgreSQL на >1000 сущностей; это не замер production-нагрузки.

Источники: [route](../../apps/web/src/app/api/dashboard/staff/finance/all/route.ts), [HTTP](../../apps/web/src/lib/financeAllDashboardHttpService.ts), [service, полная сборка data и диапазона](../../apps/web/src/lib/financeAllDashboardService.ts), [financeAllQuerySchema](../../apps/web/src/lib/validation/schemas.ts).

### GET `/api/dashboard/finance/cash-report`

<!-- api-contract: GET /api/dashboard/finance/cash-report -->

Касса за день по филиалам (с 2026-12-16). Доступ — Manager wrapper (владелец текущего бизнеса, Bearer или cookie); limiter отсутствует. Query проверяется строгой `cashReportQuerySchema`:

| Поле | Допустимое значение |
| --- | --- |
| `date` | Необязательно, существующая `YYYY-MM-DD`; по умолчанию today бизнеса из SQL-календаря |
| `branchId` | Необязательный UUID филиала текущего бизнеса; без него — все филиалы |

Успех — `data`: `{ date, branches: [{ branchId, branchName, noBranch, cash, card, transfer, nonCash, packageAmount, packageVisits, tips, tipsCash, tipsNonCash, cashPayouts, cashCorrections, packageSales, packageSalesCash, packageRefunds, packageRefundsCash, expectedCash, linesCount, shiftsCount, openShifts }], unassignedPackageSales: { total, cash, count } }`. Способ оплаты строки относится к услуге, расходникам и чаевым строки, с исключениями для строк «пакет» (с 2026-12-20, [SQL](../../supabase/migrations/20261220090100_finance_review_reports.sql), [FINANCE_RULES «Способ оплаты и касса»](../FINANCE_RULES.md)): расходники и чаевые такой строки — наличные. `cash` — услуги наличных строк + расходники наличных и пакетных строк (чаевые не входят); `card` / `transfer` — услуга + расходники + чаевые; `nonCash = card + transfer`; `packageAmount` — услуги строк, оплаченных пакетом (`packageVisits` — число таких визитов); `tips` — все чаевые, `tipsCash` — наличные чаевые (отданы мастеру, не в кассе), `tipsNonCash` — чаевые картой и переводом (уже внутри `nonCash`); `cashPayouts` — выплаты и авансы мастерам наличными (записи `staff_payouts` с `method = cash`, бизнес-дата `paid_at` = день, по филиалу, записанному в выплате); `cashCorrections` — корректировки наличными за день со знаком, отдельной строкой, в `expectedCash` не входят; `packageSales` / `packageSalesCash` — пакеты с ценой, проданные в этот день в филиале, всего и наличными (продажа остаётся в своём дне и после отмены); `packageRefunds` / `packageRefundsCash` — возвраты за пакеты, отменённые в этот день в филиале продажи (с 2026-12-27, D2), всего и наличными; `expectedCash = cash + packageSalesCash - packageRefundsCash - cashPayouts`. С 2026-12-27 строка предоплаты с другими услугами записи несёт способ оплаты клиента: в `packageAmount` уходит только её `package_amount` (стоимость визита), остальное — в `cash`/`card`/`transfer`. Без фильтра филиала смены без филиала (ни у смены, ни у мастера), выплаты и продажи пакетов без филиала приходят последним элементом `branches` с `branchId = null`, `branchName = null`, `noBranch = true` («Без филиала»), если там что-то есть. `unassignedPackageSales` оставлен для старых клиентов: те же продажи без филиала, что уже внутри элемента «Без филиала». Учитываются открытые и закрытые смены дня, `openShifts` показывает, сколько из них ещё открыты.

Ошибки: 400 validation; 401/403 от wrapper; 403 forbidden, если филиал чужой или у пользователя нет финансового доступа; 500 с фиксированным текстом «Не удалось получить кассовый отчёт» (текст БД логируется, в ответ не попадает). Источники: [route](../../apps/web/src/app/api/dashboard/finance/cash-report/route.ts), [service](../../apps/web/src/lib/finance/cashReportService.ts), [SQL `read_daily_cash_report`](../../supabase/migrations/20261216090100_finance_cash_report_and_export.sql).

### GET `/api/dashboard/finance/lines`

<!-- api-contract: GET /api/dashboard/finance/lines -->

Все строки смен бизнеса за период, для CSV (с 2026-12-16). Доступ — Manager wrapper, но SQL `export_shift_lines` пускает только **владельца** бизнеса (owner_id или роль owner) и супер-админа; роль admin получает 403. Query — строгая `shiftLinesQuerySchema`:

| Поле | Допустимое значение |
| --- | --- |
| `dateFrom`, `dateTo` | Обязательные `YYYY-MM-DD`, `dateFrom <= dateTo`, не больше 366 дней |
| `branchId` | Необязательный UUID филиала текущего бизнеса |

Успех — `data`: `{ dateFrom, dateTo, lines: [{ shiftDate, branchName, staffName, shiftStatus, autoClosed, clientName, serviceName, serviceAmount, discountAmount, consumablesAmount, tipAmount, paymentMethod, percentMaster, bookingId, createdAt }] }`, по дате, филиалу, мастеру и времени создания строки. Филиал строки (фильтр `branchId` и `branchName`) — филиал смены, а если он не указан — филиал мастера, как в кассе. Больше 5 000 строк (с 2026-12-20: ответ функции Vercel ограничен 4,5 МБ) — 400 «Больше 5 000 строк за период — выберите период короче или один филиал.». Сайт строит CSV через общий `toCsv` (защита от формул) и `formatMoneyPlain` (копейки-тыйыны с округлением как в core-domain, без `toFixed`).

Ошибки: 400 validation/период/слишком много строк; 401/403 от wrapper; 403 «Выгрузку может сделать только владелец бизнеса»; 500 с фиксированным текстом. Источники: [route](../../apps/web/src/app/api/dashboard/finance/lines/route.ts), [service](../../apps/web/src/lib/finance/cashReportService.ts), [SQL `export_shift_lines`](../../supabase/migrations/20261216090100_finance_cash_report_and_export.sql).

### GET `/api/dashboard/finance/packages`

<!-- api-contract: GET /api/dashboard/finance/packages -->

Пакеты визитов как предоплата за период (с 2026-12-19, [FINANCE_RULES «Пакеты визитов»](../FINANCE_RULES.md)). Доступ — Manager wrapper (владелец или админ текущего бизнеса); SQL `read_visit_package_finance` проверяет актора ещё раз. Query — строгая `visitPackageFinanceQuerySchema`: обязательные `dateFrom`, `dateTo` (не больше 366 дней), необязательный `branchId` филиала текущего бизнеса (фильтрует по филиалу продажи).

Успех — `data`: `{ dateFrom, dateTo, branchId, asOf, sales: { count, total, cash, card, transfer }, advanceRemaining, advancePackages, expiredUnused, salesList: [{ id, soldAt, clientName, planName, salePrice, paymentMethod, branchId, visitsTotal, remainingVisits, validUntil, soldByName, cancelledAt, refundAmount }], refunds: { count, total, cash, card, transfer }, refundsList: [{ id, cancelledAt, soldAt, clientName, planName, salePrice, refundAmount, paymentMethod, branchId, reason, cancelledByName }], uses: [{ id, packageId, bookingId, usedAt, clientName, planName, visitAmount, prepaid, revertedAt, revertReason, revertedByName, packageCancelled, packageCancelledAt }] }` (`packageCancelled` / `packageCancelledAt` — продажа пакета отменена, когда; такое списание не отменяется, кнопки нет; с 2026-12-27). `sales` — «Продажи пакетов» с ценой по бизнес-дате продажи (не оборот услуг, отменённые остаются); `refunds`/`refundsList` — возвраты по продажам, отменённым в периоде (по дате отмены, с 2026-12-27); отменённая к `asOf` продажа аванса не даёт; `planName` — название, под которым пакет продан; `advanceRemaining` — «Аванс по пакетам (остаток)» на дату `asOf` (= `dateTo`, но не позже сегодня, с 2026-12-20, [SQL](../../supabase/migrations/20261220090100_finance_review_reports.sql)): цена продажи пакетов, проданных к этой дате и действующих на неё, минус стоимость визитов, списанных к ней и не отменённых к ней; `expiredUnused` — то же у пакетов, срок которых истёк к `asOf`. Период — не больше 366 дней (SQL отказывает при большем). Визит пакета с ценой стоит `salePrice / visitsTotal` (до тыйына, половина вверх; последний визит берёт остаток), в смене это оборот строки со способом оплаты «пакет» без скидки, мастер получает свой процент от него. `uses` — списания периода по дате списания (до 500), включая скидочные карты (`prepaid: false`, `visitAmount` — цена визита после скидки) и отменённые. Удалённая запись оставляет `bookingId = null`, удалённый аккаунт — имя клиента на момент продажи.

Ошибки: 400 validation/период; 401/403 от wrapper; 403 «Нет доступа к отчёту по пакетам»; 500 «Не удалось получить отчёт по пакетам» (текст БД только в логе). Источники: [route](../../apps/web/src/app/api/dashboard/finance/packages/route.ts), [service](../../apps/web/src/lib/finance/visitPackageFinanceService.ts), [SQL](../../supabase/migrations/20261219090000_visit_package_prepayment.sql).

### GET `/api/dashboard/finance/certificates`

<!-- api-contract: GET /api/dashboard/finance/certificates -->

Подарочные сертификаты за период ([правила](../GIFT_CERTIFICATES.md)).

| Поле | Значение |
| --- | --- |
| Доступ | Manager wrapper; SQL `read_gift_certificate_finance`: владелец или платформенный админ |
| Query | как у `/packages`: `dateFrom`, `dateTo`, `branchId?` |
| Успех | `data`: `{ sales, refunds: { count, total, cash, card, transfer }, used: { count, total }, advanceRemaining, advanceCertificates, expiredUnused }` |
| Ошибки | 400; 401; 403; 500 |

### POST `/api/staff/shift/certificate`

<!-- api-contract: POST /api/staff/shift/certificate -->

Ставит сертификат на сохранённую строку открытой смены или снимает его. Сумму считает база.

| Поле | Значение |
| --- | --- |
| Доступ | Без `staffId` — мастер в своей смене (заголовок `x-kezek-staff-id` выбирает карточку); с `staffId` — владелец. Limiter `normal` |
| Тело | strict `{ itemId, code: строка \| null, expectedRevision, staffId? }`; `null` снимает; код понимается и внутри ссылки |
| Успех | `data`: `{ itemId, certificateId, certificateAmount, left, revision }` |
| Ошибки | 404 `not_found`; 409 `CERTIFICATE_CANCELLED`, `CERTIFICATE_EXPIRED`, `CERTIFICATE_SOLD_LATER`, `CERTIFICATE_EMPTY`, `SHIFT_STALE`, `SHIFT_CLOSED`; 503, если сертификат занят другой командой |

### POST `/api/dashboard/visit-packages/uses/[id]/revert`

<!-- api-contract: POST /api/dashboard/visit-packages/uses/[id]/revert -->

Отменяет ошибочное списание визита с пакета (с 2026-12-19). Доступ — Manager wrapper, limiter `normal`; SQL `revert_visit_package_use` пускает владельца и админа бизнеса пакета. Путь — UUID записи списания (`uses[].id` из отчёта выше). Body — строгий `{ reason }`, строка 3–500 символов после обрезки пробелов.

Эффект: визит возвращается в пакет (`remainingVisits + 1`, не больше числа визитов пакета), у записи списания сохраняются время, кто отменил и причина — запись не удаляется и не даёт снова автоматически списать визит за эту же запись; у записи клиента снимается применённый пакет (и акция, данная вместе с ним на непокрытые услуги), строка открытой смены сразу возвращается к цене до льготы и остаётся обычной строкой. С 2026-12-27 (S6) ничего не списывается автоматически с другого пакета: повторное списание — только когда строку сохраняют с выбранным пакетом (`packageId` в позиции `POST /api/staff/shift/items`). Повторная отмена возвращает `alreadyReverted: true` без изменений. Визит, уже учтённый в закрытой смене, не отменяется.

Успех — `data`: `{ useId, packageId, remainingVisits, alreadyReverted }`. Ошибки: 400 «Укажите причину отмены…» или лишние поля; 400 «Визит уже учтён в закрытой смене — отменить списание нельзя.»; 404 «Списание визита не найдено в этом бизнесе»; 403 нет доступа; 409 `business_mismatch` (заголовок `X-Kezek-Biz-Id` о другом бизнесе); 409 `details.code` `PACKAGE_CANCELLED` (продажа пакета отменена и возвращена — списание остаётся) или `PACKAGE_BUSY` (ожидание блокировки истекло — повторить); 429 limiter; 500 «Не удалось отменить списание визита». Источники: [route](../../apps/web/src/app/api/dashboard/visit-packages/uses/[id]/revert/route.ts), [service](../../apps/web/src/lib/finance/visitPackageFinanceService.ts), [SQL](../../supabase/migrations/20261219090000_visit_package_prepayment.sql).

### GET `/api/dashboard/finance/payouts`

<!-- api-contract: GET /api/dashboard/finance/payouts -->

Выплаты мастерам по всему бизнесу за период (с 2026-12-18, [FINANCE_RULES «Выплаты мастерам»](../FINANCE_RULES.md)). Доступ — Manager wrapper (владелец или админ текущего бизнеса, Bearer или cookie); SQL проверяет актора ещё раз. Query — строгая `businessPayoutsQuerySchema` (как у `/lines`): обязательные `dateFrom`, `dateTo` (`YYYY-MM-DD`, не больше 366 дней), необязательный `branchId` филиала текущего бизнеса.

Успех — `data`: `{ dateFrom, dateTo, branchId, staff: [{ staffId, staffName, isActive, masterShare, tips, tipsCash, accrued, paid, toPay, outstanding, openShifts }] }` по имени мастера; уволенный мастер без денег за период и без остатка не показывается. `accrued = masterShare + tips` закрытых смен с `shift_date` в периоде, где `tips` — чаевые картой и переводом (с 2026-12-20; наличные чаевые мастер получает сразу, они приходят отдельно в `tipsCash` и не начисляются, [SQL](../../supabase/migrations/20261220090100_finance_review_reports.sql)); фильтр филиала относит смену к филиалу смены, а если он не указан — к филиалу мастера; `paid` — сумма записей (выплаты, авансы, корректировки со знаком) с бизнес-датой `paid_at` в периоде; `toPay = accrued - paid` за период; `outstanding` — всё начисленное минус всё выплаченное по конец периода (сайт и приложение показывают его как «К выплате»). Фильтр филиала сужает смены и выплаты периода, `outstanding` остаётся общим остатком мастера. `openShifts` — открытые смены периода (их заработок ещё не начислен).

Ошибки: 400 validation/период; 401/403 от wrapper; 403 «Нет доступа к выплатам этого мастера» (чужой филиал или нет финансового доступа); 500 «Не удалось получить выплаты» (текст БД только в логе). Источники: [route](../../apps/web/src/app/api/dashboard/finance/payouts/route.ts), [service](../../apps/web/src/lib/finance/payoutsService.ts), [SQL `read_business_payouts_summary`](../../supabase/migrations/20261218090000_staff_payouts.sql).

### GET `/api/dashboard/staff/[id]/payouts`

<!-- api-contract: GET /api/dashboard/staff/[id]/payouts -->

Выплаты и итоги одного мастера за период (с 2026-12-18). Доступ — Manager wrapper; мастер должен быть из текущего бизнеса. Query — строгая `staffPayoutsQuerySchema`: обязательные `dateFrom`, `dateTo` (не больше 366 дней).

Успех — `data`: `{ staffId, dateFrom, dateTo, totals: { masterShare, tips, tipsCash, accrued, paid, toPay, outstanding, closedShifts, openShifts, byKind: { payout, advance, correction } }, payouts: [{ id, staffId, branchId, kind, amount, method, reason, paidAt, createdBy, createdByName, createdAt }] }`; записи периода от новых к старым, не больше 500. Смысл итогов — как у `/api/dashboard/finance/payouts`.

Ошибки: 400; 401/403 от wrapper; 403 для мастера чужого бизнеса; 500 с фиксированным текстом. Источники: [route](../../apps/web/src/app/api/dashboard/staff/[id]/payouts/route.ts), [service](../../apps/web/src/lib/finance/payoutsService.ts), [SQL `read_staff_payouts`](../../supabase/migrations/20261218090000_staff_payouts.sql).

### POST `/api/dashboard/staff/[id]/payouts`

<!-- api-contract: POST /api/dashboard/staff/[id]/payouts -->

Записывает выплату, аванс или корректировку мастеру (с 2026-12-18). Журнал только дополняется: записи нельзя изменить или удалить (триггер `PAYOUT_APPEND_ONLY` для любой роли), ошибку исправляют новой корректировкой. Доступ — Manager wrapper, limiter `normal`; SQL `record_staff_payout` пускает владельца и админа бизнеса (`finance_can_manage_business`). Заголовок `Idempotency-Key` (UUID, необязательный): повтор с тем же ключом возвращает уже созданную запись с `replayed: true`; тот же ключ с другим мастером, видом, суммой, способом или причиной (а если они переданы — с другой датой `paidAt` или филиалом) — 409; одновременные повторы с одним ключом создают одну запись (с 2026-12-20, [SQL](../../supabase/migrations/20261220090000_finance_review_fixes.sql)).

Body — строгая `recordStaffPayoutSchema`:

| Поле | Значение |
| --- | --- |
| `kind` | `payout` \| `advance` \| `correction` |
| `amount` | Сом, не больше 2 знаков после запятой, по модулю ≤ 100 000 000; `payout`/`advance` > 0, `correction` ≠ 0 (минус уменьшает выплаченное) |
| `method` | `cash` \| `card` \| `transfer`; наличные попадают в кассу дня (`cashPayouts`) |
| `reason` | Строка до 500; для `correction` обязательна, не короче 3 символов |
| `paidAt` | Необязательно, ISO с часовым поясом; по умолчанию сейчас; не в будущем (5 минут допуска) и не старше 400 дней |
| `branchId` | Необязательный UUID филиала текущего бизнеса; по умолчанию — домашний филиал мастера, а если его нет и у бизнеса один филиал — этот филиал; филиал сохраняется в записи и определяет кассу |

Успех — `data`: запись в форме элемента `payouts` и `replayed`. Ошибки: 400 «Проверьте выплату…», «Укажите причину корректировки…», «Дата выплаты…», некорректный `Idempotency-Key` или лишние поля; 403 «Мастер или филиал не найден в этом бизнесе» / «Нет доступа к выплатам этого мастера»; 409 повтор ключа с другой записью; 429 limiter; 500 «Не удалось записать выплату». Источники: [route](../../apps/web/src/app/api/dashboard/staff/[id]/payouts/route.ts), [service](../../apps/web/src/lib/finance/payoutsService.ts), [SQL](../../supabase/migrations/20261218090000_staff_payouts.sql).

### GET `/api/dashboard/staff/[id]/finance`

<!-- api-contract: GET /api/dashboard/staff/[id]/finance -->

Устаревающий endpoint: HTTP логирует рекомендацию `/api/staff/finance?staffId={id}`. Он по-прежнему исполняет собственный сервис, поэтому нельзя считать его простым alias нового payload.

| Часть | Контракт |
| --- | --- |
| Доступ | Manager + staff; `id` — UUID |
| Query | Строгая `staffFinanceByIdQuerySchema`: только необязательная календарная `date` в `YYYY-MM-DD`, год 1900–2100; без неё текущая дата |
| Limiter | Нет в route |
| Успех | `data`: `today`, `bookings`, `services`, `allShifts`, `staffPercentMaster`, `staffPercentSalon`, `hourlyRate`, `currentHoursWorked`, `currentGuaranteedAmount`, `isDayOff` (и `branchClosed: true`, когда день свободен из-за закрытого филиала), `stats` |
| Ошибки | 400 validation для query/UUID; 401/403 от manager wrapper; 404 not_found при staff-проверке; 500 internal при ошибках смен/истории; прочие исключения — по общей обёртке |

`today` содержит `exists`, `status`, `shift`, `items`; без смены это false/none/null/пустой массив. Вложенная смена и позиции строятся отдельным legacy-сервисом; полная форма — в источнике ниже. Query `period`, `start_date`, `end_date` из старого описания отклоняются. Часть ошибок загрузки позиций/bookings/services сводится к пустым данным; история без пагинации. Нельзя обещать ни тот же формат, ни те же расчёты, что у `/staff/finance`, без сравнения построителей.

Источники: [route](../../apps/web/src/app/api/dashboard/staff/[id]/finance/route.ts), [HTTP](../../apps/web/src/lib/deprecatedStaffFinanceHttpService.ts), [legacy service и сборка data](../../apps/web/src/lib/deprecatedStaffFinanceService.ts), [schema](../../apps/web/src/lib/validation/schemas.ts).

Для `allShifts` canonical и legacy finance readers используют [readStaffHistory](../../apps/web/src/lib/finance/staffHistory.ts): один staff+biz, полная история без REST cap, caller RLS, non-success при ошибке. All-time история сохранена для выбора периода в клиенте; её объём не ограничен календарным годом. Закрытые master_share/salon_share — уже итоговые выплаты, гарантия и topup повторно не применяются.

### GET `/api/dashboard/staff/[id]/finance/stats`

<!-- api-contract: GET /api/dashboard/staff/[id]/finance/stats -->

Это подробная статистика со сменами и позициями, а не прежний пример из четырёх итоговых полей. Limiter в route отсутствует.

| Ветка доступа | Поведение |
| --- | --- |
| Заголовок начинается с `Bearer ` | Если вызывающий — владелец или админ текущего бизнеса (manager context) и мастер из пути принадлежит этому бизнесу — ветка владельца, как для cookie (приложение владельца, с 2026-12-07). Иначе staff request; UUID пути обязан совпасть со staffId пользователя, иначе 403 forbidden. Staff дополнительно читается с фильтром бизнеса; ошибка/отсутствие — 404 |
| Без такого заголовка | Manager + staff; 401/403 от manager wrapper и 404 при недоступном staff |

| Query | Фактическая обработка |
| --- | --- |
| `period` | `month` или `year` выбирают эти периоды; **любое другое значение**, включая неизвестное, нормализуется в `day` |
| `date` | Необязательно; `YYYY-MM-DD` для day, `YYYY-MM` для month, `YYYY` для year. Проверяются календарь/месяц и год 1900–2100; при отсутствии/пустой строке берётся today бизнеса из scoped SQL calendar |
| Прочие поля | Парсер их не читает; строгой query-schema здесь нет |

Успех: `data: { stats: StaffFinanceStatsPayload }`. Полная форма `stats` — тип **StaffFinanceStatsPayload** в [finance/types.ts](../../apps/web/src/lib/finance/types.ts) и объект `stats` в сервисе. Он включает `period`, `dateFrom`, `dateTo`, `staffName`, количества смен/клиентов, финансовые итоги, признаки гарантированной оплаты и `shifts` с snake_case финансовыми полями и `items`. Соседний тип `StaffFinanceStatsResponse` в том же файле описывает плоскую `stats`; фактический HTTP использует **data.stats**, поэтому этот response-тип не служит точным описанием wire-обёртки.

**С 2026-12-16:** `totalAmount`, `totalMaster`, `totalSalon`, `totalConsumables`, `totalTopupAmount`, `totalBaseMasterShare` и другие итоги считаются только по **закрытым** сменам; добавлен `totalTips`. Открытые смены идут отдельно в `preliminary: { shifts, totalAmount, totalMaster, totalSalon, totalConsumables, totalTips, totalTopup }` («предварительно»). У смен в `shifts[]` новые поля `discount_amount`, `tips_amount`, `auto_closed`, у позиций — `discount_amount`, `tip_amount`, `payment_method`. С 2026-12-10 у позиции со скидкой есть необязательный `discount_source` (`package` | `promotion`), как в `today.items[]`. `salon_share` может быть отрицательным: доплату до минимума салон платит из кассы.

Ошибки: 400 validation от парсера даты; 500 internal при ошибке основного запроса смен. В Bearer-ветке id пути — явная карточка (заголовок, если есть, должен совпасть); отказы карточки — 400/403 как в «Карточка сотрудника», `UNAUTHORIZED`/auth-подобные исключения — 401, остальные — 500 (в том числе исключение неверного UUID этой ветки); manager-ветка неверный UUID передаёт в общую обёртку как 400. Дополняются явными 403/404 выше.

**Календарь и версия:** снимок содержит ledger_revision, timezone, day_start/day_end и day_hours для каждой смены. Начальная дата в обоих web stats hooks берётся из server dateFrom, выбранная человеком дата остаётся буквальной календарной меткой. Устаревшие ответы другого периода/сотрудника не заменяют текущие данные. Открытая гарантия ограничена концом исходного локального дня; закрытая выплата и ставка берутся из сохранённой смены. [SQL календаря и снимка](../../supabase/migrations/20261110131000_shift_hours_adjustment.sql).

**Границы периода:** смены и их полные позиции читаются одним `read_finance_report_snapshot` с dateFrom/dateTo; отдельного добавления сегодняшней смены нет. Ошибка зависимости или неполный снимок — 500, без пустой fallback-map. Закрытые суммы/выплаты берутся из сохранённого результата закрытия; открытые рассчитываются по ledger. Исторические месяц/год, високосный февраль и >1000 позиций проверены локально. `totalClients` по-прежнему считает позиции, а не уникальных людей. [SQL](../../supabase/migrations/20261110110000_reporting_completeness.sql), [read adapter](../../apps/web/src/lib/finance/reportSnapshot.ts).

Источники: [route](../../apps/web/src/app/api/dashboard/staff/[id]/finance/stats/route.ts), [HTTP и две auth-ветки](../../apps/web/src/lib/staffFinanceStatsHttpService.ts), [service, парсер и расчёты](../../apps/web/src/lib/staffFinanceStatsService.ts), [типы payload](../../apps/web/src/lib/finance/types.ts).

## Акции филиала

Правила пакета исправлений акций (решения от 10.12.2026, [миграция](../../supabase/migrations/20261226090400_promotions_fix_pack.sql)). Общий контекст пяти операций — Manager wrapper (владелец или админ текущего бизнеса; Bearer или cookie), limiter `normal` у каждой. UUID пути проходят `getRouteParamUuid`. Тело читается после авторизации; неверный JSON — 400 validation «Проверьте данные акции» с `details: { field: "body", code: "invalid" }`.

Поддерживаются только `free_after_n_visits` («каждый N-й визит в этом филиале — бесплатно») и `first_visit_discount` («скидка на первый визит в салон»). `birthday_discount`, `referral_free`, `referral_discount_50` остаются в enum для старых строк, но создать или изменить такую акцию нельзя — 400 «Этот тип акции пока недоступен», `details: { field: "promotion_type", code: "promotion_type_unavailable" }`; разрешено только выключить (`{ "is_active": false }`) или удалить. База их не применяет и клиентам не показывает. Список типов и проверка — `@shared-client/promotions` (общий для сайта и приложения).

Ошибки проверки (400 validation, `details: { field, code }`):

| field | code | Сообщение |
| --- | --- | --- |
| `promotion_type` | `promotion_type_unavailable` | «Этот тип акции пока недоступен» |
| `params.visit_count` | `visit_count_invalid` | «Количество визитов — целое число от 2 до 1000» |
| `params.discount_percent` | `discount_percent_invalid` | «Процент скидки — целое число от 1 до 100» |
| `title_ru` | `required` | «Необходимо указать тип акции и заголовок» |
| `title_*`, `description_*` | `too_long` | «Название — до 200 символов, описание — до 2000» |
| `valid_from`, `valid_to` | `invalid_date`, `dates_order` | «Проверьте даты: начало акции не может быть позже окончания» |
| `body`, `params`, `is_active` | `invalid` | «Проверьте данные акции» |

Значений по умолчанию нет: пустой или нулевой процент — ошибка, а не 20 %, пустое N — ошибка, а не 7. В БД те же правила держит CHECK `branch_promotions_params_by_type_check`; если старая строка не проходит, расчёт визита её просто пропускает (никогда не ломает отметку визита или закрытие смены).

### POST `/api/dashboard/branches/[branchId]/promotions`

<!-- api-contract: POST /api/dashboard/branches/[branchId]/promotions -->

Создаёт акцию в филиале текущего бизнеса. Сначала раздел: владелец выключил «Акции» — 409 `section_off` ([BUSINESS_SECTIONS](../BUSINESS_SECTIONS.md)). Затем тариф: без функции «Акции» — 403 `plan_feature_required` (`details: { feature, required_plan, plan }`, тот же диалог тарифа на сайте и в приложении).

| Body | Контракт |
| --- | --- |
| `promotion_type` | `free_after_n_visits` или `first_visit_discount` |
| `params` | `{ "visit_count": 2..1000 }` (целое) или `{ "discount_percent": 1..100 }` (целое); сохраняется только ключ своего типа |
| `title_ru` | Обязательна, до 200 символов после обрезки пробелов |
| `title_ky`, `title_en` | Необязательны, до 200; пустая строка — null |
| `description_ru`, `description_ky`, `description_en` | Необязательны, до 2000; пустая строка — null |
| `is_active` | boolean, по умолчанию true |
| `valid_from`, `valid_to` | `YYYY-MM-DD` (реальная дата) или null; начало не позже конца. Даты — календарные дни бизнеса |

Успех: `data: { promotion }` — строка БД (`select('*')`, включая `deactivated_at`). Ошибки: 409 `business_mismatch`: необязательный заголовок `X-Kezek-Biz-Id` называет не текущий бизнес (ничего не меняется); 409 `section_off`; 404 филиал не найден; 400 таблица выше; 403 тариф; 500 при ошибке вставки (текст БД только в логе).

```json
{
  "promotion_type": "free_after_n_visits",
  "title_ru": "Каждый пятый визит бесплатно",
  "title_ky": "Ар бир бешинчи келүү акысыз",
  "params": { "visit_count": 5 },
  "is_active": true
}
```

Как акция применяется к визиту — [docs/FINANCE_RULES.md](../FINANCE_RULES.md) и раздел «Акции» в [SYSTEM_FEATURES_DOCUMENTATION.md](../../SYSTEM_FEATURES_DOCUMENTATION.md).

Источники: [route](../../apps/web/src/app/api/dashboard/branches/[branchId]/promotions/route.ts), [HTTP](../../apps/web/src/lib/branchPromotionsHttpService.ts), [service](../../apps/web/src/lib/branchPromotionsService.ts), [проверка](../../apps/web/src/lib/branchPromotionValidation.ts).

### GET `/api/dashboard/branches/[branchId]/promotions`

<!-- api-contract: GET /api/dashboard/branches/[branchId]/promotions -->

| Часть | Контракт |
| --- | --- |
| Вход | UUID `branchId`; query не читается |
| Limiter | `read` |
| Успех | `data: { promotions }`: все строки `branch_promotions` филиала (активные, выключенные, скрытых типов) с `usage_count`, по `created_at` от новых. `promised_bookings` — только у акции, которую остановило выключение раздела и которой ещё не пользовались: число будущих записей, сделанных до этого (при удалении они потеряют скидку), `null` — посчитать не удалось |
| Ошибки | 404 филиал не найден; 500 при ошибке списка или подсчёта использований (ноль больше не подставляется молча) |

Источники: [route](../../apps/web/src/app/api/dashboard/branches/[branchId]/promotions/route.ts), [HTTP](../../apps/web/src/lib/branchPromotionsHttpService.ts), [listBranchPromotions](../../apps/web/src/lib/branchPromotionsService.ts).

### PATCH `/api/dashboard/branches/[branchId]/promotions/[promotionId]`

<!-- api-contract: PATCH /api/dashboard/branches/[branchId]/promotions/[promotionId] -->

| Часть | Контракт |
| --- | --- |
| Вход | UUID `branchId`, `promotionId`; JSON с любым набором полей POST |
| Limiter | `normal` |
| Успех | `data: { promotion }`, обновлённая строка |
| Ошибки | 409 `business_mismatch`: необязательный заголовок `X-Kezek-Biz-Id` называет не текущий бизнес (ничего не меняется); 409 `section_off`; 404 акция не найдена в этом филиале и бизнесе; 400 таблица выше; 403 `plan_feature_required`; 500 при ошибке чтения или записи |

Тело сливается с текущей строкой и проверяется целиком: смена типа без параметров нового типа — 400; даты сверяются с сохранённой второй границей. Раздел и тариф проверяются, когда изменение включает акцию (`is_active` false → true), меняет тип или параметры или новыми датами возвращает включённую акцию в её срок на сегодня (по часовому поясу бизнеса); тексты, выключение и даты, которые не оживляют закончившуюся или ещё не начавшуюся акцию, доступны всегда. Те же правила держит триггер `enforce_plan_feature_promotions` для прямых записей клиентской сессии ([миграция 20261226090500](../../supabase/migrations/20261226090500_promotions_review_fixes.sql)). Выключение заполняет `deactivated_at`, включение очищает: визит, начавшийся до выключения, ещё получает акцию. Изменения касаются будущих расчётов; уже оплаченные визиты не меняются.

Источники: [route](../../apps/web/src/app/api/dashboard/branches/[branchId]/promotions/[promotionId]/route.ts), [HTTP](../../apps/web/src/lib/branchPromotionHttpService.ts), [service](../../apps/web/src/lib/branchPromotionService.ts), [проверка](../../apps/web/src/lib/branchPromotionValidation.ts).

### DELETE `/api/dashboard/branches/[branchId]/promotions/[promotionId]`

<!-- api-contract: DELETE /api/dashboard/branches/[branchId]/promotions/[promotionId] -->

| Часть | Контракт |
| --- | --- |
| Вход | UUID обоих параметров; body/query не читаются |
| Limiter | `normal` |
| Успех | `{"ok":true}`; если акцией уже пользовались — строка не удаляется, а выключается: `{"ok":true,"archived":true}` |
| Ошибки | 409 `business_mismatch`: необязательный заголовок `X-Kezek-Biz-Id` называет не текущий бизнес (ничего не меняется); 404 акция не найдена; 500 «Не удалось выключить акцию» или ошибка удаления |

Тариф и раздел не проверяются: удалить или выключить можно всегда. История использований (`client_promotion_usage`) сохраняется.

Источники: [route](../../apps/web/src/app/api/dashboard/branches/[branchId]/promotions/[promotionId]/route.ts), [HTTP](../../apps/web/src/lib/branchPromotionHttpService.ts), [deleteBranchPromotion](../../apps/web/src/lib/branchPromotionService.ts).

### POST `/api/dashboard/bookings/[id]/promotion/revert`

<!-- api-contract: POST /api/dashboard/bookings/[id]/promotion/revert -->

Отменяет ошибочно применённую акцию к записи (с 2026-12-10). Доступ — Manager wrapper, limiter `normal`; SQL `revert_promotion_use` (только service role) ещё раз проверяет, что актор — владелец или админ бизнеса записи. Путь — UUID записи (`bookings.id`). Body — `{ reason }`, строка 3–500 символов после обрезки пробелов.

Эффект: снимок акции с записи снимается, строка использования удаляется (копия снимка, кто и почему — в `promotion_use_reverts`); если визит есть в открытой смене, строке возвращается сумма до скидки, скидка строки обнуляется, итоги смены и доля мастера пересчитываются. Запись остаётся «Выполнено», акция к ней повторно не применяется. Визит в закрытой смене не трогается — сначала переоткройте смену.

Успех — `data`: `{ bookingId, restoredAmount, shiftId }` (`shiftId` null, если строки смены нет). Ошибки: 400 «Укажите причину отмены акции — не короче 3 символов.» (`details.code: promotion_revert_reason_required`); 400 «Визит уже учтён в закрытой смене — сначала переоткройте смену.» (`promotion_revert_shift_closed`); 404 «К этой записи не применена акция» (`promotion_not_applied`, также для записи другого бизнеса); 403 «Отменять акции может только владелец бизнеса»; 409 «Смена сейчас сохраняется или закрывается. Попробуйте ещё раз.» (`details.code: promotion_revert_retry`: взаимная блокировка или ожидание блокировки с сохранением или закрытием той же смены, ничего не изменено, запрос можно повторить); 429 limiter; 500 «Не удалось отменить акцию». Отмена берёт блокировки в порядке сохранения и закрытия смены: мастер, смена, запись ([миграция 20261226090500](../../supabase/migrations/20261226090500_promotions_review_fixes.sql)). Источники: [route](../../apps/web/src/app/api/dashboard/bookings/[id]/promotion/revert/route.ts), [service](../../apps/web/src/lib/promotionRevertService.ts), [SQL](../../supabase/migrations/20261226090400_promotions_fix_pack.sql).

## Управление сменами из дашборда

### POST `/api/dashboard/staff/[id]/shift/open`

<!-- api-contract: POST /api/dashboard/staff/[id]/shift/open -->

| Часть | Контракт |
| --- | --- |
| Доступ | Manager + staff; `id` — UUID сотрудника |
| Query | Необязательный `date`: существующая `YYYY-MM-DD`; без него business-local today из scoped SQL calendar |
| Body | Не читается |
| Limiter | ingress600/min; после verified manager context user5/min + business300/min |
| Успех | `data: { shift }` |
| Ошибки | 400 validation при неверной дате, отсутствии филиала у новой смены или рабочих часов в explicit-ветке; 409 при future/no-row historical date или SQL-конфликте; 401/403 manager wrapper/RPC; 404 staff-проверки; 500 internal при ошибках чтения/RPC; 429 limiter; прочие исключения — по общей обёртке |

Сервис вызывает тот же checked RPC `open_staff_shift_safe` через authenticated-клиент; его staff/shift locks сериализуют создание и reopen с Save/Close. Все успешные ветки возвращают полную строку shift, включая ledger_revision. Уже открытая смена возвращается без повторной записи.

Новая смена разрешена только за today бизнеса; SQL ставит фактическое opened_at и не принимает придуманное время прошлого дня. Существующая закрытая смена переоткрывается manager: исходные opened_at/expected_start/late_minutes сохраняются, closed_at сбрасывается, revision повышается, закрытые агрегаты пересчитываются. Future дата отвергается даже при наличии строки. Explicit scheduling проверяется при новом открытии; исторический reopen не требует повторно изобретать изменившееся расписание. [Calendar/Open implementation](../../supabase/migrations/20261110114000_finance_calendar.sql).

Источники: [route](../../apps/web/src/app/api/dashboard/staff/[id]/shift/open/route.ts), [HTTP](../../apps/web/src/lib/dashboardStaffShiftOpenHttpService.ts), [service](../../apps/web/src/lib/dashboardStaffShiftOpenService.ts).

### POST `/api/dashboard/staff-shifts/[id]/update-hours`

<!-- api-contract: POST /api/dashboard/staff-shifts/[id]/update-hours -->

| Часть | Контракт |
| --- | --- |
| Доступ | Manager wrapper передаёт проверенный userId как actor. UUID смены валидируется; SQL повторно проверяет actor, бизнес и статус под блокировкой |
| Body | Строгий JSON: конечное number hours_worked 0–25 и обязательный целый expectedRevision ≥0. Часы округляются до двух знаков; фактический предел — длина локального дня смены (23/24/25) |
| Limiter | normal |
| Успех | data: { shift } с канонической полной строкой и повышенным ledger_revision |
| Ошибки | 400 JSON/schema/UUID/выход за локальный день; 401/403 контекст или actor; 404 смена отсутствует в бизнесе; 409 устаревшая версия или переоткрытие; 500 запись не подтверждена; 429 limiter |

```json
{ "hours_worked": 8.5, "expectedRevision": 7 }
```

Сверено по исходникам и изолированным synthetic PostgreSQL/UI/service tests 10 ноября 2026; это не свидетельство deployment. Клиент получает revision, timezone и day_hours вместе с финансовым снимком, захватывает исходную версию при открытии редактора и не заменяет её при фоновом обновлении. Во время запроса ввод блокируется; 409 или неподтверждённый результат сохраняют черновик и требуют явного discard/reload. Автоматического переноса ввода на новую версию нет.

Сервис читает scoped snapshot и вызывает общий calculateShiftFinancials с сохранёнными total_amount, consumables_amount, percent_master/percent_salon и hourly_rate. Текущие условия сотрудника не переоценивают закрытую смену. Service-only command блокирует staff → shift, повторно проверяет closed + expectedRevision и границы дня по TZ бизнеса, затем сама считает доли по новым часам (присланный расчёт — только сверка сумм), атомарно меняет часы/доли и пересчитывает day/month/year aggregates. Ledger, cash totals и исторические ставки не переписываются. Ошибка агрегатов откатывает всю команду, включая revision. Обычный день не допускает 25 часов.

Источники: [route](../../apps/web/src/app/api/dashboard/staff-shifts/[id]/update-hours/route.ts), [HTTP](../../apps/web/src/lib/dashboardStaffShiftUpdateHoursHttpService.ts), [service](../../apps/web/src/lib/dashboardStaffShiftUpdateHoursService.ts), [core-domain calculation](../../packages/core-domain/src/finance/shift.ts), [UI editor](../../apps/web/src/app/dashboard/staff/[id]/finance/components/StaffFinanceShiftCard.tsx), [SQL command и snapshot](../../supabase/migrations/20261110131000_shift_hours_adjustment.sql), [isolated SQL regression](../../scripts/test-shift-hours-adjustment-isolated.mjs).

## Живая очередь мастера

Очередь мастера в кабинете на сайте (`/staff`) и в приложении ([WALK_IN_QUEUE](../WALK_IN_QUEUE.md) §10). Доступ: `getStaffContextForRequest` (`X-Kezek-Staff-Id` для мастера нескольких бизнесов); только своя очередь: SQL сверяет `staff.user_id` с актором. Limiter — route `normal`; у `GET` счёт в памяти сервера: открытая страница спрашивает раз в 15 секунд. «Позвать» отправляет «Мастер готов» сразу, как на ресепшене. Талон, «ответ команды» и ошибки — как у ресепшена ([BUSINESS_WORKFLOWS](BUSINESS_WORKFLOWS.md#живая-очередь-ресепшен)). «Убрать» у мастера нет.

### GET `/api/staff/queue`

<!-- api-contract: GET /api/staff/queue -->

| Часть | Контракт |
| --- | --- |
| Успех | `data: { queue_day, settings, staff[] }` — как `GET /api/dashboard/queue`, один мастер (сам), его талоны и записи всех филиалов. У него же `ahead: { waiting, serving, booked_ahead, next_booking_at }` — кто ещё впереди сегодня, для вопроса «Закрыть смену?» ([поля](BUSINESS_WORKFLOWS.md#get-apidashboardqueuestaffstaffid)); у ресепшена `ahead` — `null` |
| Ошибки | 401/403/400 карточки сотрудника; ошибки очереди |

### POST `/api/staff/queue`

<!-- api-contract: POST /api/staff/queue -->

| Часть | Контракт |
| --- | --- |
| Вход | `Idempotency-Key`; JSON strict `{ branch_id? (по умолчанию филиал карточки), service_ids (1–5, только свои услуги), client_id?, client_name?, client_phone?, client_email? }`; `staff_id` не принимается; аккаунт — как у ресепшена (клиент бизнеса или с совпавшим подтверждённым контактом) |
| Успех | `data: { entry, replayed }` |
| Ошибки | 400 (`walk_in_client_unknown`); карточка; 409 `walk_in_request_conflict`; 429 — больше 30 добавлений за 10 минут; ошибки очереди |

### POST `/api/staff/queue/take`

<!-- api-contract: POST /api/staff/queue/take -->

| Часть | Контракт |
| --- | --- |
| Что | «Принять клиента» ([WALK_IN_QUEUE](../WALK_IN_QUEUE.md) §17): визит начинается сразу. Работает и при выключенной живой очереди |
| Вход | `Idempotency-Key`; JSON strict `{ service_ids (1–5, только свои услуги), client_name?, client_phone?, confirmed? }` |
| Успех | ответ команды с талоном в `serving`. Без `confirmed`, когда мастеру нужно что-то знать: `data: { entry: null, asks: { minutes, waiting?: { entry_id, status, client_name, count }, serving?: { entry_id, client_name }, booking?: { start_at, end_at, now, client_name }, elsewhere?: { start_at, now } } }`, ничего не изменено; тот же запрос с тем же ключом и `confirmed: true` начинает визит |
| Ошибки | 400; карточка; 409 `walk_in_request_conflict`, `walk_in_already_queued`; 429 — больше 30 за 10 минут; ошибки очереди |

### POST `/api/staff/queue/[id]/visit-link`

<!-- api-contract: POST /api/staff/queue/[id]/visit-link -->

| Часть | Контракт |
| --- | --- |
| Что | QR визита: одноразовая ссылка `/v/<ключ>` на свой визит, который идёт или закончился не больше двух часов назад. Новая ссылка отменяет прежнюю |
| Успех | `data: { url, expiresAt }`, ссылка живёт 24 часа. В базе хранится только хеш ключа |
| Ошибки | 403 `forbidden` для чужого визита; 404; 409 `visit_taken` (у визита уже есть клиент с аккаунтом), `walk_in_invalid_transition` |

### POST `/api/staff/queue/[id]/call`

<!-- api-contract: POST /api/staff/queue/[id]/call -->

| Часть | Контракт |
| --- | --- |
| Что | как `POST /api/dashboard/queue/[id]/call`, только для своих талонов |
| Успех | ответ команды |
| Ошибки | 403 `forbidden` для чужого талона; 404; 409; ошибки очереди |

### POST `/api/staff/queue/[id]/start`

<!-- api-contract: POST /api/staff/queue/[id]/start -->

| Часть | Контракт |
| --- | --- |
| Что | как `POST /api/dashboard/queue/[id]/start`, только для своих талонов |
| Успех | ответ команды |
| Ошибки | 403 `forbidden` для чужого талона; 404; 409; ошибки очереди |

### POST `/api/staff/queue/[id]/done`

<!-- api-contract: POST /api/staff/queue/[id]/done -->

| Часть | Контракт |
| --- | --- |
| Что | как `POST /api/dashboard/queue/[id]/done`, только для своих талонов |
| Успех | ответ команды |
| Ошибки | 403 `forbidden` для чужого талона; 404; 409; ошибки очереди |

### POST `/api/staff/queue/[id]/skip`

<!-- api-contract: POST /api/staff/queue/[id]/skip -->

| Часть | Контракт |
| --- | --- |
| Что | как `POST /api/dashboard/queue/[id]/skip`, только для своих талонов |
| Успех | ответ команды |
| Ошибки | 403 `forbidden` для чужого талона; 404; 409; ошибки очереди |

### POST `/api/staff/queue/[id]/return`

<!-- api-contract: POST /api/staff/queue/[id]/return -->

| Часть | Контракт |
| --- | --- |
| Что | как `POST /api/dashboard/queue/[id]/return`, только для своих талонов |
| Успех | ответ команды |
| Ошибки | 403 `forbidden` для чужого талона; 404; 409 `walk_in_already_queued`, `walk_in_invalid_transition`; ошибки очереди |

### POST `/api/staff/queue/call-next`

<!-- api-contract: POST /api/staff/queue/call-next -->

| Часть | Контракт |
| --- | --- |
| Что | «Позвать следующего» и «Готово, следующий» в своей очереди |
| Вход | как `POST /api/dashboard/queue/staff/[staffId]/call-next`: необязательное тело `{ finish_id?, entry_id? }` |
| Успех | ответ команды |
| Ошибки | 400 `validation`; 409 `walk_in_queue_empty`; ошибки очереди |

Источники: [HTTP](../../apps/web/src/lib/walkInQueue/walkInQueueHttp.ts), [service](../../apps/web/src/lib/walkInQueue/walkInQueueService.ts), [schemas](../../apps/web/src/lib/walkInQueue/walkInQueueSchemas.ts), [SQL](../../supabase/migrations/20261231690000_queue_real_time.sql), [тесты](../../apps/web/src/__tests__/lib/walkInQueue/walkInQueueHttp.test.ts), [SQL-тест](../../scripts/test-walk-in-queue-db.mjs).

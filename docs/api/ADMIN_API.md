# API: административные операции

Статус: справочник исходников, общая статическая сверка **2026-11-01**, ENG-31 обновлён и проверен изолированно **2026-11-11**; runtime с remote-сервисами **NOT_RUN**. Владелец: maintainers API. Аудитория: разработчики и эксплуатация. Цель — выбрать правильный метод, разобрать реальный ответ и видеть границы контроля до интеграции. Для исполнения нужен отдельно разрешенный доступ к среде и конкретной операции; destructive/admin actions в рамках этой сверки не выполнялись.

Покрытие: **82 пути / 100 явно экспортированных методов**. Это все `/admin/api/*` и остаток `/api/admin/*`; пять ранее описанных admin endpoints находятся в [AUTH_AND_INTEGRATIONS.md](AUTH_AND_INTEGRATIONS.md). Общий каталог — [API_DOCUMENTATION.md](../../API_DOCUMENTATION.md); правила изменений — [CONTRIBUTING.md](../../CONTRIBUTING.md), открытые проблемы — [ENGINEERING_FINDINGS.md](../ENGINEERING_FINDINGS.md).


Обновление 9–10 ноября 2026: прежние unbound VIEW-проверки переведены на общий caller-bound helper; 15 отрицательных [route cases](../../apps/web/src/__tests__/api/admin/caller-bound-role-gates.test.ts) отвергают обычного caller даже при наличии чужого global super_admin. Metrics, metrics/stats, metrics/auth-flow и finance-logs используют [adminHttpAccess](../../apps/web/src/lib/adminHttpAccess.ts) до service client: 401 без identity, 403 без global роли, 503 при ошибке проверки. [Изолированные access tests](../../apps/web/src/__tests__/api/admin/privileged-diagnostics-access.test.ts) прошли; реальный deployment/RLS этим не подтвержден.

## Как читать таблицы

`R(fields)` — HTTP 200, JSON с `ok:true` и перечисленными полями **в корне**; `R()` — только `{"ok":true}`. `D(data)` — HTTP 200, `{"ok":true,"data":...}`. Это условная запись shape, не JSON example. В большинстве legacy routes failure — `{"ok":false,"error":"текст или код"}`; ряд operations возвращает `message` или `code` вместо/в дополнение к `error`. Это неоднородное API, не единый SDK response type. Когда указан тип/return из source, он определяет вложенные поля.

Во всех строках с проверкой пользователя возможен 401; после проверки роли — 403. С 13 декабря 2026 каждый маршрут только для суперадмина проверяет роль через [requireCurrentSuperAdmin](../../apps/web/src/lib/adminHttpAccess.ts) до чтения данных: 401 `auth` без сессии, 403 `forbidden` без глобальной роли, 503 `service_unavailable` при сбое проверки роли (раньше часть маршрутов отвечала на сбой 400 или 403, а часть его не проверяла); тело `{ok:false,error,message}`. Таблица [route cases](../../apps/web/src/__tests__/api/admin/super-admin-role-gate.test.ts) покрывает все три ветки. Большинство legacy handlers возвращает DB/provider message в `error` с 400 и unexpected exception с 500. Таблицы выделяют дополнительные ветки; точный код — по source link. У routes без catch/`withErrorHandler` thrown error не имеет гарантированного JSON envelope. Общие helpers: [apiErrorHandler](../../apps/web/src/lib/apiErrorHandler.ts), [validation](../../apps/web/src/lib/validation/apiValidation.ts), [routeParams](../../apps/web/src/lib/routeParams.ts).

| Auth в таблицах | Реально исполняемый контроль |
| --- | --- |
| `CURRENT` | Подтверждённый cookie user + [adminAccess](../../apps/web/src/lib/adminAccess.ts): `is_super_admin()` вызывается тем же session client без actor-параметра. Принимается только boolean true без ошибки; identity задаёт `auth.uid()` в SQL |
| `RPC` | Cookie user + boolean result `is_super_admin()` через cookie client; permission decision делегирован БД |
| `BIZ` | Cookie user, затем `is_super_admin()` либо `has_role(owner/admin, business id)` |
| `DB` | Нет явной проверки пользователя/роли до query; используется cookie client и контроль делегирован RPC/RLS |

Канонический `is_super_admin()` определён в [maintenance ACL migration](../../supabase/migrations/20261110132000_privileged_maintenance_acl.sql): global role с platform scope, `super_admins_legacy` либо legacy `user_roles` с `biz_id IS NULL` и super_admin key. Чужой или tenant-scoped super_admin не разрешает доступ. То же правило как список аккаунтов — [`super_admin_user_ids()`](../../supabase/migrations/20261119140000_one_super_admin_rule.sql), только для service role (DB-10): по нему сервер выбирает получателей заявок и блокирует удаление аккаунта суперадмина, а триггер `guard_last_super_admin` во всех трёх хранилищах не даёт убрать последнего суперадмина ни удалением, ни изменением записи, ни удалением аккаунта. Локальные SQL/API tests не доказывают deployed migration. Остальные RPC остаются отдельными зависимостями. Layout страницы не заменяет HTTP authorization; [middleware](../../apps/web/src/middleware.ts) не устанавливает общий admin role gate.

**Limiter:** на всех `/admin/api/*` в этом документе нет `withRateLimit`. У трех `/api/admin/ratings/*` лимиты указаны отдельно. Это не подтверждает внешние gateway/WAF правила. `OPTIONS` ниже — явно написанные handlers; неявные ответы framework не считаются отдельными контрактами.

## Пользователи

<!-- api-contract: GET /admin/api/users/list -->
<!-- api-contract: GET /admin/api/users/search -->
<!-- api-contract: POST /admin/api/users/create -->
<!-- api-contract: POST /admin/api/users/[id]/update-basic -->
<!-- api-contract: PUT /admin/api/users/[id]/update-basic -->
<!-- api-contract: POST /admin/api/users/[id]/toggle-super -->
<!-- api-contract: POST /admin/api/users/[id]/send-magic-link -->
<!-- api-contract: POST /admin/api/users/[id]/suspend -->
<!-- api-contract: POST /admin/api/users/[id]/delete -->
<!-- api-contract: DELETE /admin/api/users/[id]/delete -->

| METHOD / path и source | Auth / input | Успех и ошибки | Side effects и ограничения |
| --- | --- | --- | --- |
| GET [`/admin/api/users/list`](../../apps/web/src/app/admin/api/users/list/route.ts) | `CURRENT`; query schema: `q` trim/lowercase; `page` 1..1000 default 1, `perPage` 1..200 default 50, `status` all/active/blocked default all | `R(items,page,perPage,total)`; `UserListItem`: id, full_name, email, phone, last_sign_in_at, is_super, is_blocked, block_reason. 400 query; auth codes `UNAUTHORIZED`/`FORBIDDEN`; 500 `users_unavailable` (текст БД только в логе) | Поиск (email, телефон, имя, id; символы LIKE буквальные), фильтр статуса, порядок (новые первыми) и страница выполняются на сервере service-only RPC `admin_list_users` по всему каталогу; `total` — число всех совпадений (ARCH-03). Счётчики страницы каталога — `admin_user_stats` одним запросом. `is_super` читает bounded (до 200 IDs) service-only `read_platform_admin_states`: verified actor повторно проверяется по трём stores; неполный/невалидный ответ завершается ошибкой, не false-флагами. |
| GET [`/admin/api/users/search`](../../apps/web/src/app/admin/api/users/search/route.ts) | `RPC`; optional `q` trim, без max length | `R(items)` из `auth_users_view`: id,email,phone,full_name; 400 DB | До 20 строк, поиск OR/ilike email/phone/name; q вставляется в PostgREST filter string без отдельного escaping. Это другой поиск, чем users/list |
| POST [`/admin/api/users/create`](../../apps/web/src/app/admin/api/users/create/route.ts) | `RPC`; JSON email и/или phone, full_name, password. Email format; phone E.164. При email password минимум 8 после trim; phone-only запрещает password | `R(id,method)`; method `email_password` или `phone_otp`. 400 validation/role RPC; **409 для любого createUser error**; 500 unexpected | Создает Auth user с подтвержденными переданными email/phone, при имени upsert profile. Это не отправка OTP. Profile upsert error не проверяется; invalid JSON заменяется пустым объектом |
| POST, PUT [`/admin/api/users/[id]/update-basic`](../../apps/web/src/app/admin/api/users/[id]/update-basic/route.ts) | `CURRENT`; path id; JSON optional full_name/email/phone, trim, без schema email/phone | `R()`; 400 missing id/role/update; 404 `user_not_found` | Меняет Auth user через service client. Пропущенное/пустое имя становится null metadata; email/phone null превращаются в undefined и не очищают старые значения. Profiles явно не обновляет |
| POST [`/admin/api/users/[id]/toggle-super`](../../apps/web/src/app/admin/api/users/[id]/toggle-super/route.ts) | `CURRENT`; UUID path ID, strict JSON `{makeSuper:boolean}`, обязательное поле | `D({isSuperAdmin:boolean})`; 400 input, 403 повторная SQL-проверка actor, 404 target, 409 последний admin, 503 неподтверждённый исход | Service-only [atomic command](../../supabase/migrations/20261110134000_platform_admin_commands.sql) под общим lock выдаёт canonical global role или снимает её из всех трёх global stores. Tenant roles сохраняются. Самоотзыв последнего admin запрещён внутри этой команды; ENG-31 assignment triggers дополнительно запрещают выдачу роли suspended/pending-lifecycle target |
| POST [`/admin/api/users/[id]/send-magic-link`](../../apps/web/src/app/admin/api/users/[id]/send-magic-link/route.ts) | `RPC`; path id (UUID, асинхронные params), body игнорируется | `R(link)` с action_link либо null; 400 невалидный id/role/getUser/no email/generateLink | Вызывает Auth `generateLink` с redirect `<NEXT_PUBLIC_SITE_ORIGIN>/auth/callback?next=/admin`, возвращает секретную ссылку для входа под пользователем. Письмо не отправляется |
| POST [`/admin/api/users/[id]/suspend`](../../apps/web/src/app/admin/api/users/[id]/suspend/route.ts) | `CURRENT`; UUID path ID; strict JSON `{block:boolean,reason?:string}`; reason ≤500; malformed JSON/coercion/unknown fields → 400 | `R(blocked:boolean)`; 400 self/input, 403 actor, 404 target, 409 protected/pending, 503 unconfirmed | [Lifecycle service](../../apps/web/src/lib/userLifecycleHttpService.ts) prepares a service-only durable command, calls Auth ban/unban, and confirms its transaction receipt. Roles and staff identity survive suspension; unblock requires a fresh login. See lifecycle protocol below |
| POST, DELETE [`/admin/api/users/[id]/delete`](../../apps/web/src/app/admin/api/users/[id]/delete/route.ts) | `CURRENT`; UUID path ID; no body; cannot target self; global administrators in all three stores protected | `R()`; 400 self/input, 403 actor, 404 target, 409 owner/protected/pending, 503 unconfirmed | Auth DELETE and dependent FK cleanup share one transaction. Transfer business ownership first. Staff row retained inactive, branch-admin access removed, booking client reference detached; finance/history retained. Failed FK rolls back all changes; completed repeat returns durable receipt |

## Каталог и назначения ролей

<!-- api-contract: GET /admin/api/roles/list -->
<!-- api-contract: POST /admin/api/roles/list -->
<!-- api-contract: POST /admin/api/roles/create -->
<!-- api-contract: POST /admin/api/roles/[id]/update -->
<!-- api-contract: PATCH /admin/api/roles/[id]/update -->
<!-- api-contract: PUT /admin/api/roles/[id]/update -->
<!-- api-contract: POST /admin/api/roles/[id]/delete -->
<!-- api-contract: DELETE /admin/api/roles/[id]/delete -->

| METHOD / path и source | Auth / input | Успех и ошибки | Side effects и ограничения |
| --- | --- | --- | --- |
| GET, POST [`/admin/api/roles/list`](../../apps/web/src/app/admin/api/roles/list/route.ts) | `CURRENT`; body/query не используются | `R(items)` с `roles.*`, sort system desc/key asc; 400 DB | Только чтение, без pagination |
| POST [`/admin/api/roles/create`](../../apps/web/src/app/admin/api/roles/create/route.ts) | `CURRENT`; key regex `[a-z0-9_-]{2,32}`, непустое name; optional description | `R(id)`; 400 validation/DB, duplicate не выделен в 409 | Insert role через cookie client; key super_admin задает `is_system:true`, прочие false |
| POST, PATCH, PUT [`/admin/api/roles/[id]/update`](../../apps/web/src/app/admin/api/roles/[id]/update/route.ts) | `CURRENT`; path id; optional name/description, trim/empty→null | `R()` даже при пустом patch или update без совпавшей строки; 400 missing id/DB | Меняет только name/description, не key/is_system. Params извлекаются через getRouteParam с поддержкой Promise |
| POST, DELETE [`/admin/api/roles/[id]/delete`](../../apps/web/src/app/admin/api/roles/[id]/delete/route.ts) | `CURRENT`; id, body игнорируется | `R()`; 404 missing role; 400 system role/FK/DB | Удаляет nonsystem role; FK error преобразуется в сообщение о назначениях. Params извлекаются через getRouteParam с поддержкой Promise |

## Категории

<!-- api-contract: GET /admin/api/categories/list -->
<!-- api-contract: GET /admin/api/categories/existing -->
<!-- api-contract: POST /admin/api/categories/create -->
<!-- api-contract: POST /admin/api/categories/[id]/update -->
<!-- api-contract: POST /admin/api/categories/[id]/delete -->
<!-- api-contract: DELETE /admin/api/categories/[id]/delete -->

| METHOD / path и source | Auth / input | Успех и ошибки | Side effects и ограничения |
| --- | --- | --- | --- |
| GET [`/admin/api/categories/list`](../../apps/web/src/app/admin/api/categories/list/route.ts) | `RPC`; без input | `R(items)` — необработанный result `categories_with_usage_v2` либо []; 400 RPC; общего catch нет | Чтение через cookie RPC; вложенный deployed shape не определен в route и не выдуман здесь |
| GET [`/admin/api/categories/existing`](../../apps/web/src/app/admin/api/categories/existing/route.ts) | `RPC`; без input | `D(string[])`; 400 DB | Собирает unique trimmed categories из первых максимум 10000 businesses, сортирует. Это не полный catalog categories и не полный scan при большей базе |
| POST [`/admin/api/categories/create`](../../apps/web/src/app/admin/api/categories/create/route.ts) | `RPC`; name_ru required, optional slug/is_active; slug default transliteration name, regex `[a-z0-9-]{2,}` | `R(id)`; 400 validation/DB, 409 duplicate slug | Insert categories; is_active default true; полного runtime body schema нет |
| POST [`/admin/api/categories/[id]/update`](../../apps/web/src/app/admin/api/categories/[id]/update/route.ts) | `RPC`; UUID id; optional name_ru/slug/is_active/propagateSlug. Переданное имя не пустое; slug null/empty генерируется из имени | `R(updated,slug)`; 404 category; 400 validation/DB; 409 duplicate | При propagateSlug вызывает `cat_replace_slug` **до** update категории. Две операции не атомарны; ошибка update может оставить замененные связи. Empty patch → updated=false |
| POST, DELETE [`/admin/api/categories/[id]/delete`](../../apps/web/src/app/admin/api/categories/[id]/delete/route.ts) | `RPC`; id; optional force default false, invalid JSON→{} | `R(removed)` — число business references; 404 category; 400 used-without-force/DB | force сначала вызывает `cat_remove_slug`, потом удаляет category. Нет общей транзакции; `removed` не счетчик удаленных categories |

## Бизнесы и филиалы

Public contacts — `contact_phone`, `contact_whatsapp`, `contact_email`, `website_url`; правила — [validatePublicContacts](../../apps/web/src/lib/businessContacts.ts): нормализация телефонов/E.164, email до 254, HTTPS website. Helper возвращает **все четыре поля**, пропущенные становятся null. Это важно для partial update.

<!-- api-contract: POST /admin/api/businesses/create -->
<!-- api-contract: PATCH /admin/api/businesses/[id]/update -->
<!-- api-contract: POST /admin/api/businesses/[id]/branch-limit -->
<!-- api-contract: POST /admin/api/businesses/[id]/delete -->
<!-- api-contract: POST /admin/api/businesses/[id]/branches/create -->
<!-- api-contract: OPTIONS /admin/api/businesses/[id]/branches/create -->
<!-- api-contract: POST /admin/api/businesses/[id]/branches/[branchId]/update -->
<!-- api-contract: PATCH /admin/api/businesses/[id]/branches/[branchId]/update -->
<!-- api-contract: PUT /admin/api/businesses/[id]/branches/[branchId]/update -->
<!-- api-contract: OPTIONS /admin/api/businesses/[id]/branches/[branchId]/update -->
<!-- api-contract: POST /admin/api/businesses/[id]/branches/[branchId]/delete -->
<!-- api-contract: DELETE /admin/api/businesses/[id]/branches/[branchId]/delete -->
<!-- api-contract: GET /admin/api/businesses/[id]/branches/[branchId]/schedule -->
<!-- api-contract: POST /admin/api/businesses/[id]/branches/[branchId]/schedule -->

| METHOD / path и source | Auth / input | Успех и ошибки | Side effects и ограничения |
| --- | --- | --- | --- |
| POST [`/admin/api/businesses/create`](../../apps/web/src/app/admin/api/businesses/create/route.ts) | `RPC`; [ManualBusinessCreationInput](../../apps/web/src/lib/manualBusinessCreationService.ts): name 2..160, slug derived/max80, optional phone, непустой categories array, branch_limit integer1..1000, reason10..1000, acknowledge_manual=true, optional duplicate_override | **201** `R(id)`; failure `{ok:false,code,error?,duplicates?}`; access 401 `unauthorized`, 403 `forbidden`, 503 `role_check_failed` (роль проверяется до разбора тела); 400 validation/query; 409 slug_taken/possible_duplicate; 500 audit_failed/unexpected_error | Создает approved business без owner и audit context. Categories проверяются active; duplicate searches максимум10 name+10 phone matches. При audit failure делает best-effort delete business, не транзакцию. normalizePhone может вернуть null; это не schema, гарантирующая отказ на каждый некорректный phone |
| PATCH [`/admin/api/businesses/[id]/update`](../../apps/web/src/app/admin/api/businesses/[id]/update/route.ts) | `RPC`; id; строгий непустой JSON по [businessUpdateSchema](../../apps/web/src/lib/validation/businessUpdateSchemas.ts): optional name,slug,categories,address,phones,is_approved,contacts,audience (`women`/`men`/`all`, [AUDIENCE_SPLIT](../AUDIENCE_SPLIT.md)) | `D(updated row)`; 404 missing/fetch error; 409 slug; 400 JSON/schema/validation/update | Только переданные поля; omitted contacts сохраняются. Categories null/[] очищают; phone list нормализуется без E.164 validation. Boolean только boolean, неизвестные поля и пустой patch отклоняются |
| POST [`/admin/api/businesses/[id]/branch-limit`](../../apps/web/src/app/admin/api/businesses/[id]/branch-limit/route.ts) | `RPC`; JSON branch_limit integer1..1000 | `R(branch_limit)`; 400 input/DB; 409 ниже текущего числа branches; catch отсутствует | Count и update отдельные; не доказывает отсутствие race с созданием branch. Update не проверяет existence affected row |
| POST [`/admin/api/businesses/[id]/delete`](../../apps/web/src/app/admin/api/businesses/[id]/delete/route.ts) | `RPC`; path id, body не читается | `R()`; 404 `not_found`; 409 `conflict` с объяснением, если есть история; 500 без текста БД | Service RPC `delete_business_without_history(p_biz_id)` (DB-14): в одной транзакции и только без истории (записи, смены, финансовые операции, графики, акции, рефералы, проданные пакеты); роли бизнеса снимаются, владелец остаётся пользователем. Бизнес с историей снимают с одобрения |
| POST [`/admin/api/businesses/[id]/branches/create`](../../apps/web/src/app/admin/api/businesses/[id]/branches/create/route.ts) | `RPC`; name required; optional address,is_active,lat/lon, directory_links,inherit_business_contacts,contacts. Если одна координата задана, нужны обе, затем validateLatLon | `R(id)`; 400 validation/DB; 409 branch limit через [branchCreateError](../../apps/web/src/lib/branchCreateService.ts) | Insert branch, coords EWKT; is_active default true, inheritance default true. [resolveInitialDirectoryLinks](../../apps/web/src/lib/branchCreateService.ts) может взять links исходной заявки для первого филиала |
| OPTIONS [`/admin/api/businesses/[id]/branches/create`](../../apps/web/src/app/admin/api/businesses/[id]/branches/create/route.ts) | Без auth/input | **204**, пустое тело | Не выполняет создание и не добавляет CORS headers в handler |
| POST, PATCH, PUT [`/admin/api/businesses/[id]/branches/[branchId]/update`](../../apps/web/src/app/admin/api/businesses/[id]/branches/[branchId]/update/route.ts) | [caller-bound global-super](../../apps/web/src/lib/adminHttpAccess.ts); awaited path params; [branchUpdateSchema](../../apps/web/src/lib/validation/businessUpdateSchemas.ts), общий [updateBranch](../../apps/web/src/lib/branchUpdateService.ts) | `R(updated:true)`; 401/403/503 access; 404 missing branch; 400 JSON/schema/validation/DB | Все три метода имеют PATCH semantics: omitted поля сохраняются, null очищает nullable поля; lat/lon только парой. Пустой patch отклоняется. Проверка принадлежности и update ограничены branch_id + biz_id; affected rows после precheck отдельно не проверяются |
| OPTIONS [`/admin/api/businesses/[id]/branches/[branchId]/update`](../../apps/web/src/app/admin/api/businesses/[id]/branches/[branchId]/update/route.ts) | Без auth/input | **204**, пустое тело | Нет mutation/CORS headers |
| POST, DELETE [`/admin/api/businesses/[id]/branches/[branchId]/delete`](../../apps/web/src/app/admin/api/businesses/[id]/branches/[branchId]/delete/route.ts) | `RPC`; ids URL; body не используется | `R()`; 400 чужой филиал; 409 `BRANCH_IN_USE`/`BRANCH_HAS_HISTORY` с объяснением; 500 без текста БД | Та же команда `delete_branch_without_history`, что и `/api/branches/[id]/delete` (DB-14, ARCH-08): одна транзакция, только филиал без истории; записи, смены и использование акций не удаляются |
| GET [`/admin/api/businesses/[id]/branches/[branchId]/schedule`](../../apps/web/src/app/admin/api/businesses/[id]/branches/[branchId]/schedule/route.ts) | `RPC`; ids URL; проверка branch belongs biz | `R(schedule)` с day_of_week,intervals,breaks; 404 branch; 400 DB | Читает branch_working_hours, sort day_of_week, без изменения |
| POST [`/admin/api/businesses/[id]/branches/[branchId]/schedule`](../../apps/web/src/app/admin/api/businesses/[id]/branches/[branchId]/schedule/route.ts) | `RPC`; JSON schedule array, `ScheduleItem` в route: day_of_week, intervals/start/end, breaks/start/end | `R()`; 404 branch; 400 bad array/DB; 409 SCHEDULE_BOOKING_CONFLICT в explicit mode | При [explicitSchedulingEnabled](../../apps/web/src/lib/scheduling/config.ts) вызывает replace_branch_schedule с actor. Legacy: delete старых rows, затем insert рабочих дней; delete error не проверяется, общей транзакции нет. Пустое/неполное расписание не имеет одинаковых гарантий в двух режимах |

## Участники бизнеса

<!-- api-contract: GET /admin/api/businesses/[id]/members/list -->
<!-- api-contract: POST /admin/api/businesses/[id]/members/add -->
<!-- api-contract: POST /admin/api/businesses/[id]/members/grant -->
<!-- api-contract: POST /admin/api/businesses/[id]/members/revoke -->
<!-- api-contract: POST /admin/api/businesses/[id]/members/demote -->

| METHOD / path и source | Auth / input | Успех и ошибки | Side effects и ограничения |
| --- | --- | --- | --- |
| GET [`/admin/api/businesses/[id]/members/list`](../../apps/web/src/app/admin/api/businesses/[id]/members/list/route.ts) | `RPC`; biz UUID; сессия обязательна (getUser), права проверяет `members_of_biz`: супер-админ, owner или admin бизнеса | `R(items)` (`Item`: user_id,email,phone,full_name,roles[]); 400 id; 401 без сессии; 403 `forbidden` при отказе RPC; 500 `members_unavailable` (текст БД только в логе) | Только members_of_biz, без запасного чтения `user_roles_with_user` (с 17.11.2026 представление отдаёт сессии лишь её строки). Без pagination |
| POST [`/admin/api/businesses/[id]/members/add`](../../apps/web/src/app/admin/api/businesses/[id]/members/add/route.ts) | `RPC`; email или нормализуемый phone, optional full_name, role_key, sendTempPassword | `R(created_user,sent_temp_email,sent_temp_sms,temp_password_skipped?)`; 400 input/Auth/roles; 500 missing created id/provider exception | Находит аккаунт, подтвердивший этот email или телефон (`find_accounts_by_contact`; телефон нормализуется один раз: `0555…` → `+996555…`), иначе создаёт новый (ARCH-03); role_key super_admin явно запрещен, остальные ищет в roles (строгой enum schema нет). Назначает role_id. Временный пароль (sendTempPassword) получает только аккаунт, созданный этим запросом: пароль существующего аккаунта не сбрасывается, ответ содержит `temp_password_skipped: "existing_account"` |
| POST [`/admin/api/businesses/[id]/members/grant`](../../apps/web/src/app/admin/api/businesses/[id]/members/grant/route.ts) | `BIZ` + иерархия ролей; user_id UUID; role_key из allowlist, default client. `owner` выдаёт только super_admin, `admin` — только owner | `R()`; 400 user/role_key/DB; 401 `auth`; 403 `forbidden` (не super_admin/owner/admin бизнеса), forbidden_role; 503 `service_unavailable`, если сама проверка ролей (`is_super_admin`/`has_role`) упала; duplicate23505 игнорируется | Insert role_id через service. Для owner отдельно update businesses.owner_id, error не проверяет. Не снимает предыдущих owners и не гарантирует синхронизацию двух записей |
| POST [`/admin/api/businesses/[id]/members/revoke`](../../apps/web/src/app/admin/api/businesses/[id]/members/revoke/route.ts) | `BIZ` + иерархия ролей; user_id UUID; role_key из allowlist, default client; владельца меняет только super_admin, админа — owner | `R()`; 400 user/role_key/delete; 401 `auth`; 403 `forbidden`/forbidden_role/forbidden_member; 503 `service_unavailable` при сбое проверки ролей | Удаляет конкретную business role, для owner отдельно очищает matching owner_id, error не проверяет. Нет guard последнего owner или affected-row proof |
| POST [`/admin/api/businesses/[id]/members/demote`](../../apps/web/src/app/admin/api/businesses/[id]/members/demote/route.ts) | `BIZ` + иерархия ролей; biz и user_id UUID; владельца понижает только super_admin, админа — owner | `R()`; 400 UUID/role/delete/upsert (может содержать SQL index hint); 401 `auth`; 403 `forbidden`/forbidden_member; 503 `service_unavailable` при сбое проверки ролей | Удаляет все business roles кроме client, затем upsert client. Не обновляет businesses.owner_id/staff и не транзакционен |

## Владельцы бизнеса

<!-- api-contract: GET /admin/api/businesses/[id]/owner/list -->
<!-- api-contract: POST /admin/api/businesses/[id]/owner/save -->
<!-- api-contract: PUT /admin/api/businesses/[id]/owner/save -->

| METHOD / path и source | Auth / input | Успех и ошибки | Side effects и ограничения |
| --- | --- | --- | --- |
| GET [`/admin/api/businesses/[id]/owner/list`](../../apps/web/src/app/admin/api/businesses/[id]/owner/list/route.ts) | `RPC`; biz id, body/query не используются | `R(owners)`; `OwnerInfo`: id,email,phone,full_name; 503 role check, 400 DB | Читает role_id owners; последовательно делает Auth+profile lookup каждому. Ошибочных пользователей пропускает, 200 может быть неполным. Без pagination |
| POST, PUT [`/admin/api/businesses/[id]/owner/save`](../../apps/web/src/app/admin/api/businesses/[id]/owner/save/route.ts) | `RPC`; JSON user_ids optional→[]; фильтрует непустые строки, UUID/schema/max size нет | `R(owner_ids)`; 404 Auth user; 400 USER_SUSPENDED/delete/insert, 503 role check | Проверяет users, удаляет все owner roles, вставляет выбранные, owner_id ставит первому или null. Пустой/missing user_ids снимает всех owners. Без транзакции; owner_id failure только log; duplicate IDs не удаляет |

## Заявки

<!-- api-contract: GET /admin/api/role-applications -->
<!-- api-contract: POST /admin/api/role-applications/[id]/status -->
<!-- api-contract: POST /admin/api/business-applications/[id]/status -->

| METHOD / path и source | Auth / input | Успех и ошибки | Side effects и ограничения |
| --- | --- | --- | --- |
| GET [`/admin/api/role-applications`](../../apps/web/src/app/admin/api/role-applications/route.ts) | `CURRENT`; optional status, empty/all=no filter; enum нет | `R(items)` из выбранных application fields + businesses(name,slug) + active_block_id; access 401/403/503 `{ok:false,error,message}`; DB errors `{ok:false,message}` 400; catch отсутствует | До200 newest applications и активные блокировки этих заявителей. PII/evidence links в output; не полный список при большем объеме |
| POST [`/admin/api/role-applications/[id]/status`](../../apps/web/src/app/admin/api/role-applications/[id]/status/route.ts) | `CURRENT`; action approve/reject/unblock; note trim≤1000, block_days numeric0/7/30/90 иначе0; block_id для unblock | `R()`; errors `{ok:false,message}`: 400 JSON/action/role/DB, 404 application/block, 409 processed/released. Thrown service errors не обернуты | [Service](../../apps/web/src/lib/businessRoleApplicationService.ts) approve вставляет role, owner_id и status отдельными writes; staff approve запрещен этим route. Reject/unblock идут через [policy RPC adapters](../../apps/web/src/lib/applicationPolicy.ts). Owner approve вызывает [уведомление](../../apps/web/src/lib/businessRoleApplicationNotificationService.ts); failure логируется после успешной mutation |
| POST [`/admin/api/business-applications/[id]/status`](../../apps/web/src/app/admin/api/business-applications/[id]/status/route.ts) | `RPC`; status new/contacted/approved/rejected; note≤1000, block_days0/7/30/90 для reject | Approved: `R(businessId,alreadyCreated)`; прочие `R()`; errors `{ok:false,error}`: 400 input/DB, 404 missing application при approval, 409 policy; catch отсутствует | [Approval service](../../apps/web/src/lib/businessApplicationService.ts) создает approved business, category при необходимости, owner role, связывает application; уже созданный business использует повторно. Compensation deletes best-effort, не единая транзакция. Reject через policy; new/contacted простой update без проверки affected rows. Approval и reject отправляют заявителю [уведомление](../../apps/web/src/lib/businessRoleApplicationNotificationService.ts) (reject — e-mail и Telegram с причиной из note, без WhatsApp: шаблона нет); failure не откатывает результат |

## Рейтинги

<!-- api-contract: GET /api/admin/ratings/jobs -->
<!-- api-contract: GET /api/admin/ratings/debug-entities -->
<!-- api-contract: POST /api/admin/ratings/recalculate -->
<!-- api-contract: GET /admin/api/rating-config -->
<!-- api-contract: POST /admin/api/rating-config -->
<!-- api-contract: GET /admin/api/rankings -->
<!-- api-contract: POST /admin/api/rankings/config -->
<!-- api-contract: POST /admin/api/rankings/compute -->

| METHOD / path и source | Auth / input | Успех и ошибки | Side effects и ограничения |
| --- | --- | --- | --- |
| GET [`/api/admin/ratings/jobs`](../../apps/web/src/app/api/admin/ratings/jobs/route.ts) | `CURRENT` через [read service](../../apps/web/src/lib/ratingsAdminReadService.ts); без input. Limiter normal/shared30/min | `D({jobs})` через [HTTP](../../apps/web/src/lib/ratingsAdminHttpService.ts); [jobs service](../../apps/web/src/lib/ratingsJobsService.ts) перечисляет поля id,timestamps,created_by,date_from/date_to,scope,status,progress,errors; 503 role check, 500 data query | Последние50 rating_jobs; только чтение, job не запускает |
| GET [`/api/admin/ratings/debug-entities`](../../apps/web/src/app/api/admin/ratings/debug-entities/route.ts) | `CURRENT` через [HTTP](../../apps/web/src/lib/ratingsDebugEntitiesHttpService.ts)/[service](../../apps/web/src/lib/ratingsDebugEntitiesService.ts); days parseInt default7 clamp1..90; normal/shared30/min | `D({days,window_since,with_null_rating,without_metrics_since,recent_errors})`; вложенные lists/totals в service; 503 role check | Читает staff/branches/businesses и metrics без pagination, сравнивает IDs в памяти. Детальные missing lists обрезаны до500/entity, recent errors до100 без фильтра days; query errors могут выглядеть пустыми данными |
| POST [`/api/admin/ratings/recalculate`](../../apps/web/src/app/api/admin/ratings/recalculate/route.ts) | `CURRENT` через [HTTP](../../apps/web/src/lib/ratingsManualRecalculateHttpService.ts); entity_type staff/branch/biz, непустой string entity_id; даты либо обе отсутствуют, либо обе YYYY-MM-DD с реальным календарём и from<=to; critical/shared5/min | `D({ok:true,entity_type,entity_id,action})`; range даёт recalculate_metrics, иначе recalculate_rating; 400 bad_request, 503 role check, 500 thrown/resolved RPC failure | [Service](../../apps/web/src/lib/ratingsManualRecalculateService.ts) проверяет error после каждого RPC и прекращает цепочку при отказе. Range RPC пересчитывает общий интервал, затем выбранный рейтинг. UUID и максимальная длина периода пока не проверяются; несколько RPC не объединены в транзакцию. Audit insert best-effort, ошибки журнала логируются |
| GET [`/admin/api/rating-config`](../../apps/web/src/app/admin/api/rating-config/route.ts) | `CURRENT`; без input | `R(config)` — newest active rating_global_config row либо null; 503 role check, 500 config query | Чтение, не статус пересчета |
| POST [`/admin/api/rating-config`](../../apps/web/src/app/admin/api/rating-config/route.ts) | `CURRENT`; [RatingConfigBody](../../apps/web/src/app/admin/api/rating-config/route.ts): staff_reviews/productivity/loyalty/discipline_weight defaults35/25/20/20, window_days default30; optional recalculate_history, recalculate_days_back | `R(config,recalculate_triggered,recalculate_error?)`; 400 сумма весов не100±0,01/window вне1..365, 500 insert; invalid JSON→defaults | Number coercion без finite/nonnegative/integer validation весов/window. Сначала deactivate old, затем insert new: ошибка первого шага не проверяется, второй не откатывает первый. Optional history RPC awaited при true и numeric days floor1..365; его failure возвращает **200 с recalculate_error** |
| GET [`/admin/api/rankings`](../../apps/web/src/app/admin/api/rankings/route.ts) | `CURRENT` ([requireCurrentSuperAdmin](../../apps/web/src/lib/adminHttpAccess.ts)); без input | `D({config, periods})`: `ranking_config` (`month_min_reviews`, `year_min_reviews`, `min_participants`, `top_size`, `prior_weight`, `returning_weight`, `starts_from`, `updated_at`, `updated_by`) и подсчитанные периоды с группами, как `GET /api/rankings/periods`; 500 | Чтение service role ([HTTP](../../apps/web/src/lib/rankings/rankingsHttpService.ts)); правила — [RATINGS_V2](../RATINGS_V2.md) |
| POST [`/admin/api/rankings/config`](../../apps/web/src/app/admin/api/rankings/config/route.ts) | `CURRENT`; строгий частичный объект: `month_min_reviews` 1..1000, `year_min_reviews` 1..10000, `min_participants` 1..1000, `top_size` 1..10, `prior_weight` >0..100, `returning_weight` 0..0.5 (вес возвращаемости в очках, по умолчанию 0.2), `starts_from` (`YYYY-MM-01`, начало рейтинга; по умолчанию 2026-12-01) | `D({config})`; 400 `validation` с `details.field`; 500 | Меняет пороги будущих подсчётов; замороженные снимки не меняются |
| POST [`/admin/api/rankings/compute`](../../apps/web/src/app/admin/api/rankings/compute/route.ts) | `CURRENT`; `{period: month|year, start: YYYY-MM-01, force?}` | `D({status, period_kind, period_start, groups, published, rows, notified})`; `status: frozen` — снимок уже был и не изменён; `not_started` — период раньше `starts_from` (без `force` не считается, ответ содержит `starts_from`); 400 `invalid_period`; 409 `period_not_finished`; 500 | Подсчёт закончившегося периода; `force: true` — явный пересчёт замороженного снимка (места и автор `computed_by` меняются, мастерам новых мест уходит push) |

## Метрики и состояние системы

<!-- api-contract: GET /admin/api/metrics -->
<!-- api-contract: GET /admin/api/metrics/stats -->
<!-- api-contract: GET /admin/api/metrics/auth-flow -->
<!-- api-contract: GET /admin/api/finance-logs -->
<!-- api-contract: GET /admin/api/system-health -->

Эти URL начинаются с `/admin/api`, а не `/api/admin`; старые комментарии некоторых route-файлов не совпадают с файловым маршрутом. Их описание основано только на чтении source; запрещенные probes/browser access не выполнялись.

| METHOD / path и source | Auth / input | Успех и ошибки | Side effects и ограничения |
| --- | --- | --- | --- |
| GET [`/admin/api/metrics`](../../apps/web/src/app/admin/api/metrics/route.ts) | `CURRENT`. Query schema: endpoint≤255,method≤10,statusCode100..599,date strings YYYY-MM-DD,limit1..1000 default100,offset≥0 default0,errorType≤50,minDuration≥0 | `D(rows)` + root pagination `{total,limit,offset,hasMore}`; 400 validation, 500 DB/exception | Service reads `api_request_metrics.*`, exact count + offset page. Global caller gate выполняется до service-client query; business filter для global read не требуется. Даты — дни Бишкека: startDate с 00:00, endDate включительно до следующей полуночи (`lt`), с 2026-12-29 |
| GET [`/admin/api/metrics/stats`](../../apps/web/src/app/admin/api/metrics/stats/route.ts) | `CURRENT`. endpoint1..255 default `/api/staff/finance`, method1..10 optional; windowMinutes1..1440 default60 | `D(RPC data или {})`; 400 validation, 500 DB/exception. [get_api_metrics_stats SQL](../../supabase/migrations_archive/20260215000000_create_api_metrics_table.sql) возвращает jsonb: endpoint,method,window_minutes,request/status counters,duration statistics,error_rate,error_types,status_codes | Service RPC после global caller gate; adapter не валидирует result shape. SQL error_rate — процент0..100. Не путать с shared Redis `/api/admin/performance/stats`, где errorRate — доля |
| GET [`/admin/api/metrics/auth-flow`](../../apps/web/src/app/admin/api/metrics/auth-flow/route.ts) | `CURRENT`. windowHours1..168 default24 | `D({windowHours,ranges,current,previous,deltas})`; snapshot: started,approved,expired,failed,resolved,pending,approvedRate; 400 validation, 500 DB | 8 exact-count запросов analytics_events для Telegram mobile, две соседние временные windows. Rate=approved/started или null, pending=max(started-resolved,0). Это event counts, не cohort proof |
| GET [`/admin/api/finance-logs`](../../apps/web/src/app/admin/api/finance-logs/route.ts) | `CURRENT`. UUID staffId/bizId/shiftId optional; operationType≤100,logLevel info/warning/error; date form; limit1..1000 default100,offset≥0 | `D(rows)` + root pagination; rows `staff_finance_operation_logs.*` + staff/business join; 400 validation, 500 DB | Global super_admin читает финансовые логи с заданными filters. Exact count; endDate напрямую lte(created_at). Handler access покрыт изолированными отрицательными tests; deployed ACL не проверен |
| GET [`/admin/api/system-health`](../../apps/web/src/app/admin/api/system-health/route.ts) | `CURRENT` ([requireCurrentSuperAdmin](../../apps/web/src/lib/adminHttpAccess.ts): 401/403, 503 при сбое проверки роли); input не используется | `D(SystemHealthResponse)` с inner ok,timestamp,cronJobs,apiMetrics,uiErrors,integrations; 500 общий error handler | Счётчики (открытые смены старше 2 дней, ошибки API, UI-ошибки) читаются из `count` head-запросов. Интеграции: последний успешный вход и число неудачных за 24 ч — из `analytics_events` (`mobile_whatsapp_login_success/failed`, `telegram_mobile_login_approved/failed`), плюс GET-проверки провайдеров через [integrationsStatusService](../../apps/web/src/lib/integrationsStatusService.ts) без явного таймаута. UI errors — proxy по API 5xx; выборка последнего часа метрик ограничена 1000 строк. 200 и inner ok не доказывают здоровье всех компонентов |

## Аналитика

<!-- api-contract: POST /admin/api/analytics/track -->
<!-- api-contract: GET /admin/api/analytics/launch -->
<!-- api-contract: GET /admin/api/funnel-analytics -->

С 2026-12-29 (миграция [20261229110000](../../supabase/migrations/20261229110000_admin_launch_and_privacy.sql)) аналитика платформы — две вкладки: «Запуск» и «Воронка» ([ADMIN_LAUNCH](../analytics/ADMIN_LAUNCH.md)). Прежние `/admin/api/analytics/{overview,conversion-funnel,load,promotions}` и `/admin/api/system-analytics/overview` удалены вместе со страницами. Отчёты считаются одной SQL-функцией с ролью service; строки бизнесов клиенту не выдаются.

| METHOD / path и source | Auth / input | Успех и ошибки | Side effects и ограничения |
| --- | --- | --- | --- |
| POST [`/admin/api/analytics/track`](../../apps/web/src/app/admin/api/analytics/track/route.ts) → [HTTP](../../apps/web/src/lib/analyticsTrackHttpService.ts) | Caller optional: cookie или Bearer (mobile). Limiter `telemetry` (30/мин, было 120), только `application/json` до 4 КБ, metadata не больше 1 КБ JSON. Закрытая schema: event_type — home_view/business_page_view/booking_flow_start/booking_flow_step, source — web/mobile, session_id `^[A-Za-z0-9_-]{1,64}$`, плоская metadata, booking_id только null; home_view без бизнеса, остальные с biz_id | `D({ok:true})`; без записи `D({ok:true,skipped:true})` — бизнес не одобрен или тот же (session_id, event_type, biz_id, metadata.step) уже был за 10 минут (общий Redis; 503 без него в production); 400 validation или отказ БД, 413/415 тело, 500 `internal` без текста БД | Одни и те же правила для всех, в том числе вошедших (API-09): события `booking_*` пишет только триггер брони, метрики входа — только маршруты входа. Service insert с client_id вызывающего; принадлежность филиала бизнесу проверяет БД (`tenant_reference_guard`) |
| GET [`/admin/api/analytics/launch`](../../apps/web/src/app/admin/api/analytics/launch/route.ts) → [service](../../apps/web/src/lib/adminLaunchReportService.ts) | `CURRENT` ([requireCurrentSuperAdmin](../../apps/web/src/lib/adminHttpAccess.ts): 401/403, 503 при сбое проверки роли). `days` = 7 (по умолчанию) или 30 | `D({period{from,to,tz,days}, applications{total,pending,approved,rejected}, clientAccounts, bookings{created,online,staffMade,done,noShow}, businesses{approved,active,quietTotal,quiet[≤50 {id,name,slug,approvedAt}]}, byDay[{date,applications,clientAccounts,bookingsCreated,online,staffMade,done,noShow}], health{outboxStuck,outboxFailed24h,cronFailed24h,api5xx24h}})`; 400 `days`, 500 `server.admin.launchReportFailed` без текста БД | Только чтение, RPC `admin_launch_report(p_days)` (SECURITY DEFINER, только service_role). Дни — Бишкек, период включает сегодня. Клиенты — аккаунты без сотрудников, владельцев, супер-админов и анонимных. Онлайн/в салоне — по `bookings.created_via`, как в «Отчётах» владельца (старые записи дозаполнены миграцией 20261229130000 только по доказуемым признакам: квитанция создания, гостевая форма, живая очередь); записи с неизвестным источником не попадают ни туда, ни туда. «Активный» — запись создана/визит или позиция смены за 7 дней; «без записей» — ничего за 14 дней. `api5xx24h` покрывает только отслеживаемые API смен и финансов |
| GET [`/admin/api/funnel-analytics`](../../apps/web/src/app/admin/api/funnel-analytics/route.ts) → [service](../../apps/web/src/lib/adminFunnelReportService.ts) | `CURRENT` (401/403, 503 при сбое проверки роли); optional UUID bizId, календарные startDate/endDate (YYYY-MM-DD), source public/quickdesk. Без дат — последние 30 дней Бишкека, включая сегодня | `D({period{startDate,endDate,tz},funnel,summary})`; rows step,stepName,uniqueSessions,totalEvents,conversionRate; summary totalViews,totalBookings,overallConversionRate,totalEvents. 400 schema/даты, `server.admin.dateRangeInverted`, `server.admin.periodTooLong` (>366 дней); 500 `server.admin.funnelReportFailed` | RPC `admin_funnel_report` считает distinct session_id по 6 шагам business_view→booking_success в SQL (без выгрузки строк и без лимита REST). Шаги не связаны в когорту, конверсия шага может быть >100%. С 2026-12-29 `booking_success` пишет сервер при создании записи (`/api/quick-hold`, `/api/quick-book-guest`) под сессией из заголовка `X-Funnel-Session`; браузерный `booking_success` в `/api/funnel-events` игнорируется; одна строка на запись (уникальный индекс) |

## Чтения страниц админки (мобильное приложение)

<!-- api-contract: GET /admin/api/overview -->
<!-- api-contract: GET /admin/api/businesses/list -->
<!-- api-contract: GET /admin/api/businesses/[id]/detail -->
<!-- api-contract: GET /admin/api/businesses/[id]/branches/list -->
<!-- api-contract: GET /admin/api/businesses/[id]/branches/[branchId]/detail -->
<!-- api-contract: GET /admin/api/business-applications -->
<!-- api-contract: GET /admin/api/users/[id]/detail -->
<!-- api-contract: GET /admin/api/users/stats -->

Страницы `/admin/*` читают эти данные в server components; эти GET отдают то же JSON-ом, тем же кодом ([read service](../../apps/web/src/lib/adminPanelReadService.ts), им пользуются и страницы), через [HTTP](../../apps/web/src/lib/adminPanelHttpService.ts). Auth во всех — `CURRENT` через [adminHttpAccess](../../apps/web/src/lib/adminHttpAccess.ts) (cookie или Bearer мобильного приложения): 401 без identity, 403 без global роли, 503 при ошибке проверки. Path ID — UUID, иначе 400 `validation`. Неудачное чтение — 503 `service_unavailable` (FE-08: ошибка, не пустые данные), отсутствующая строка — 404 `not_found`. Только чтение, без side effects.

| METHOD / path и source | Страница | Успех |
| --- | --- | --- |
| GET [`/admin/api/overview`](../../apps/web/src/app/admin/api/overview/route.ts) | `/admin` | `R(configured,checks,day,counts,latestBusinesses,todayBookings,failures)`; без service role — только `configured:false,checks`. `counts` по businesses/branches/staff/services/bookings/categories; неудачная часть — в `failures`, её счётчик 0 |
| GET [`/admin/api/businesses/list`](../../apps/web/src/app/admin/api/businesses/list/route.ts) | `/admin/businesses` | `R(items)`: строки businesses (новые первыми, чтение session client) + `owner_name`, `branches_count`, `staff_count` |
| GET [`/admin/api/businesses/[id]/detail`](../../apps/web/src/app/admin/api/businesses/[id]/detail/route.ts) | `/admin/businesses/[id]` | `R(business,counts,owner,categoryOptions)`; counts branches/staff/services/bookings, owner id/email/phone/full_name или null, активные категории slug/name |
| GET [`/admin/api/businesses/[id]/branches/list`](../../apps/web/src/app/admin/api/businesses/[id]/branches/list/route.ts) | `/admin/businesses/[id]/branches` | `R(business,branches)`; business id/name/branch_limit, branches id/name/address/is_active/created_at |
| GET [`/admin/api/businesses/[id]/branches/[branchId]/detail`](../../apps/web/src/app/admin/api/businesses/[id]/branches/[branchId]/detail/route.ts) | `/admin/businesses/[id]/branches/[branchId]` | `R(branch,bizName,schedule)`; branch с coords, directory_links, контактами; schedule — branch_working_hours по дням |
| GET [`/admin/api/business-applications`](../../apps/web/src/app/admin/api/business-applications/route.ts) | `/admin/business-applications` | `R(applications,categoryNames)`; 200 новых заявок, имена активных категорий по slug и по имени в нижнем регистре |
| GET [`/admin/api/users/[id]/detail`](../../apps/web/src/app/admin/api/users/[id]/detail/route.ts) | `/admin/users/[id]` | `R(user,isSuper,ownerBusinesses,roles,roleBusinessError,suspension)`; роли без super_admin/owner, с именем бизнеса |
| GET [`/admin/api/users/stats`](../../apps/web/src/app/admin/api/users/stats/route.ts) | `/admin/users` | `R(stats)`: total, active, blocked, super из `admin_user_stats` |

## Открытые границы справочника

Проверка исходников не подтверждает deployed RLS, наличие RPC, внешние ACL, SMTP/OTP delivery или rate capacity. Отмеченные `DB` не следует превращать в утверждение «endpoint защищен, потому что это admin URL». Неатомарные цепочки, success при проигнорированном `{error}`, sync params и неодинаковые envelopes сохранены как реальные ограничения. Статусы исправлений ведутся в [ENGINEERING_FINDINGS.md](../ENGINEERING_FINDINGS.md), факты WEB-приемки этим документом не изменены. Runtime с реальными внешними сервисами **NOT_RUN**, емкость **NOT_MEASURED**.

## Блокировка и удаление пользователей (ENG-31)

Проверено локально 11 ноября 2026; это контракт исходников, не утверждение о deployed-схеме. Источники: [миграция](../../supabase/migrations/20261111090000_user_lifecycle.sql), [HTTP service](../../apps/web/src/lib/userLifecycleHttpService.ts), [изолированный Auth/REST тест](../../scripts/test-user-lifecycle-isolated.cjs).

- Администратор проверяется по собственной cookie-сессии и повторно внутри SQL. Target-защита учитывает canonical global role, legacy super-admin и global user_roles. Себя блокировать/удалять нельзя. Владельца бизнеса можно блокировать; для удаления сначала нужна передача владения.
- `prepare_user_lifecycle` сохраняет одну текущую команду на target. Повтор того же действия и reason возвращает тот же command ID; завершённый повтор не вызывает Auth заново. Пока исход не подтверждён, другое действие получает 409. Другой действующий администратор может повторить ту же незавершённую команду после потери доступа первоначальным actor.
- Auth меняет identity через штатные admin update/delete. DB triggers проверяют command marker и актуальные права, синхронизируют suspension/receipt в той же транзакции. Поздний ban старой команды не может отменить более новое unblock. Ошибка Auth или потеря ответа разрешается чтением receipt; без подтверждения — 503, а не ложный успех.
- Block использует Auth ban 876000h и сохраняет user_suspensions до явного unblock. Удаляются все сессии и refresh tokens target; роли и staff-link остаются. Session-insert guard закрывает вход, гоняющийся с ban. Unblock снимает suspension/ban, но не возвращает старые сессии. Миграция также отзывает сессии прежних user_suspensions; session-insert guard запрещает новый вход до unblock. Уже потерянные старой реализацией роли автоматически не восстанавливаются.
- PostgREST pre-request отклоняет отозванный JWT и для security-definer RPC. Restrictive RLS добавлен к существующим RLS-таблицам public/storage; после lifecycle старый session_id не оживает при unblock. Это не останавливает запрос, уже авторизованный до commit, и не удаляет ранее скачанные данные. Для новых таблиц нужен тот же restrictive guard.
- Удаление сохраняет бизнесы, строки сотрудников и бронирований, включая исторические контактные поля. Прочие зависимости следуют действующим FK CASCADE/SET NULL; это не полное стирание персональных данных и не универсальная политика хранения всех пользовательских записей. Отдельный service-only due self-deletion сохраняет собственный контракт обезличивания и receipt; его blockers повторно проверяются в момент Auth DELETE.

Операционная последовательность и восстановление неизвестного исхода: [эксплуатация](../OPERATIONS.md#user-lifecycle-eng-31).

## Тарифы (биллинг)

<!-- api-contract: GET /admin/api/billing/subscriptions -->
<!-- api-contract: GET /admin/api/billing/businesses/[bizId] -->
<!-- api-contract: POST /admin/api/billing/payments/[id]/confirm -->
<!-- api-contract: POST /admin/api/billing/payments/[id]/reject -->
<!-- api-contract: POST /admin/api/billing/refunds -->
<!-- api-contract: POST /admin/api/billing/subscriptions/[bizId]/set -->
<!-- api-contract: POST /admin/api/billing/subscriptions/[bizId]/promo -->
<!-- api-contract: POST /admin/api/billing/invoices -->
<!-- api-contract: POST /admin/api/billing/invoices/[id]/void -->
<!-- api-contract: POST /admin/api/billing/invoices/[id]/esf -->
<!-- api-contract: GET /admin/api/billing/settings -->
<!-- api-contract: PUT /admin/api/billing/settings -->
<!-- api-contract: GET /admin/api/billing/plans -->
<!-- api-contract: PUT /admin/api/billing/plans -->
<!-- api-contract: GET /admin/api/billing/promo-codes -->
<!-- api-contract: POST /admin/api/billing/promo-codes -->
<!-- api-contract: POST /admin/api/billing/launch -->
<!-- api-contract: GET /admin/api/billing/export -->

Тарифы v1 ([правила](../billing/TARIFFS.md), реализация 3 декабря 2026). Все маршруты: [requireCurrentSuperAdmin](../../apps/web/src/lib/adminHttpAccess.ts) (`CURRENT`: 401/403/503) до service client, затем service-role команда SQL, которая пишет `billing_events` с автором. Ответ `D(data)`; ошибки — `{ok:false,error,message,details:{code}}` по [billingErrors](../../apps/web/src/lib/billing/billingErrors.ts), 400 `validation` с `details.field`. Источники: [HTTP](../../apps/web/src/lib/billing/billingAdminHttpService.ts), [service](../../apps/web/src/lib/billing/billingAdminService.ts), [миграция](../../supabase/migrations/20261203090000_billing_tariffs.sql); [route-тесты](../../apps/web/src/__tests__/api/admin/billing.test.ts).

| METHOD / path | Вход | Успех и ошибки | Эффекты |
| --- | --- | --- | --- |
| GET [`/admin/api/billing/subscriptions`](../../apps/web/src/app/admin/api/billing/subscriptions/route.ts) | query `status` (trialing/active/past_due/free), `pending=1` (только с оплатами на проверке), `q` (имя бизнеса), `limit` 1..200 (50), `offset` | `D({items[], total, pending_payments[]})`: строка подписки + `businesses{name,slug,owner_id,is_approved}` + `pending_payments` (число); `pending_payments[]` — до 200 оплат `pending` (старые первыми) с `billing_invoices{number,plan_code,billing_cycle,period_kind,total_tyiyn}`, `business_name`, `has_receipt` | Только чтение |
| GET [`/admin/api/billing/businesses/[bizId]`](../../apps/web/src/app/admin/api/billing/businesses/[bizId]/route.ts) | UUID | `D({business, entitlements, invoices[], payments[] (+receipt_url, подписанная ссылка на 10 минут), refunds[], events[] (100), acceptances[]})`; 404 | Только чтение |
| POST [`/admin/api/billing/payments/[id]/confirm`](../../apps/web/src/app/admin/api/billing/payments/[id]/confirm/route.ts) | `{kkm_receipt_no?}` | `D({payment_id, invoice_id, biz_id, number, period_start, period_end, bonus_days, plan_code})`; 404, 409 `payment_not_pending`/`invoice_not_open`/`amount_mismatch` | Одна транзакция: счёт `paid` с периодом, оплата `confirmed`, подписка `active` (новый период — с подтверждения; продление — с конца оплаченного; повышение — с подтверждения + дни остатка × цена_старого / цена_нового). Владельцу — сообщение (Telegram/e-mail, без повтора при сбое) |
| POST [`/admin/api/billing/payments/[id]/reject`](../../apps/web/src/app/admin/api/billing/payments/[id]/reject/route.ts) | `{reason: 3..500}` | `D(payment)`; 400, 404, 409 | Оплата `rejected`; счёт остаётся открытым; владельцу — сообщение с причиной |
| POST [`/admin/api/billing/refunds`](../../apps/web/src/app/admin/api/billing/refunds/route.ts) | `{payment_id, amount_tyiyn > 0, reason, reference?}` | `D(refund + moved_to_free, within_14_days)`; 409 `refund_exceeds` (`details.refundable_tyiyn`), `payment_not_confirmed` | Запись возврата (неизменяемая). Полный возврат оплаты действующего периода переводит бизнес на «Старт». Правило 14 дней решает супер-админ: ответ только сообщает `within_14_days` |
| POST [`/admin/api/billing/subscriptions/[bizId]/set`](../../apps/web/src/app/admin/api/billing/subscriptions/[bizId]/set/route.ts) | `{status: free\|trialing\|active, plan_code?, billing_cycle?, period_end? (ISO с зоной), reason: 5..500}` | `D({entitlements})`; 400 | Ручная смена: `free` → «Старт»; `trialing` до `period_end`; `active` с тарифом и циклом до `period_end` (компенсация днями, договорённости) |
| POST [`/admin/api/billing/subscriptions/[bizId]/promo`](../../apps/web/src/app/admin/api/billing/subscriptions/[bizId]/promo/route.ts) | `{code \| null}` | `D({entitlements})`; 400 `promo_invalid`, 409 `promo_exhausted` | Промокод применяется к следующим счетам, пока действует; использование считается один раз на бизнес |
| POST [`/admin/api/billing/invoices`](../../apps/web/src/app/admin/api/billing/invoices/route.ts) | `{biz_id, plan_code, billing_cycle, promo_code?}` | `D({invoice})`; ошибки как у счёта владельца | Счёт от имени супер-админа, с промокодом (привязывается к подписке) |
| POST [`/admin/api/billing/invoices/[id]/void`](../../apps/web/src/app/admin/api/billing/invoices/[id]/void/route.ts) | `{reason}` | `D({invoice})`; 409 `invoice_not_open`, `payment_pending` | Счёт `void`, номер остаётся занятым |
| POST [`/admin/api/billing/invoices/[id]/esf`](../../apps/web/src/app/admin/api/billing/invoices/[id]/esf/route.ts) | `{esf_number: 1..64}` | `D({invoice})`; 409, если счёт не оплачен или номер уже есть | Номер ЭСФ один раз |
| GET, PUT [`/admin/api/billing/settings`](../../apps/web/src/app/admin/api/billing/settings/route.ts) | PUT — частичный строгий объект: `seller{name,inn,address,bank_name,bik,account,qr_payload,qr_image_url,phone,email}`, `tax_profile{mode: none\|vat_included, vat_percent, sales_tax_percent, effective_from: YYYY-MM-DD}`, `offer_version`, `offer_url`, `tariff_rules_url`, `grace_days`, `trial_days`, `launch_trial_days`, `renewal_notice_days`; квоты ИИ до запуска и в пробный период `assistant_prelaunch_quota`, `assistant_trial_quota`, `client_assistant_prelaunch_quota`, `client_assistant_trial_quota` (0..1 000 000) и их внутренние потолки `assistant_prelaunch_cost_cap_micro_usd`, `assistant_trial_cost_cap_micro_usd`, `client_assistant_prelaunch_cost_cap_micro_usd`, `client_assistant_trial_cost_cap_micro_usd` (микро-USD, 0..100 000 000 000) | `D({settings})`; 409 «версия оферты уже использовалась» | `seller` и `tax_profile` заменяются целиком. Выпущенные счета не меняются (снимки). Поля ИИ принимаются с [20261231110000](../../supabase/migrations/20261231110000_billing_ai_quotas_in_plans.sql); форма отправляет их только изменёнными |
| GET, PUT [`/admin/api/billing/plans`](../../apps/web/src/app/admin/api/billing/plans/route.ts) | PUT `{code, patch: {name_*, price_month_som, price_year_som, max_active_staff (null = без лимита), max_branches, whatsapp_monthly_quota, assistant_monthly_quota, client_assistant_monthly_quota (0..1 000 000; 0 — не входит), assistant_monthly_cost_cap_micro_usd, client_assistant_monthly_cost_cap_micro_usd (микро-USD, 0..100 000 000 000), features[], is_public, sort}}` | GET `D({plans})` (все столбцы, с внутренними потолками), PUT `D({plan + price_locked_subscriptions})` | Повышение цены фиксирует прежнюю цену продления на 30 дней для подписок этого тарифа (`price_locked_until`); уведомление владельцам об изменении цены в v1 не отправляется. Квоты ИИ видят клиенты (каталог `/pricing`, «Тариф и оплата»), потолки расходов — только супер-админ; поля ИИ принимаются с [20261231110000](../../supabase/migrations/20261231110000_billing_ai_quotas_in_plans.sql) |
| GET, POST [`/admin/api/billing/promo-codes`](../../apps/web/src/app/admin/api/billing/promo-codes/route.ts) | POST `{code: A-Z0-9_-, percent 1..99 \| fixed_tyiyn, valid_until?, max_uses?, description?}` — ровно одна скидка | GET `D({promo_codes})`, POST `D({promo_code})`; 409 `conflict` | Создание кода |
| POST [`/admin/api/billing/launch`](../../apps/web/src/app/admin/api/billing/launch/route.ts) | `{confirm: "LAUNCH"}` | `D({already_launched, launched_at, trials_started})` | Идемпотентно: ставит `launched_at` и даёт каждому бизнесу без подписки 90 дней «Салона» (`trialing`); повтор ничего не меняет |
| GET [`/admin/api/billing/export`](../../apps/web/src/app/admin/api/billing/export/route.ts) | `kind=invoices\|payments&from=YYYY-MM-DD&to=YYYY-MM-DD` (не больше 366 дней, дни Бишкека) | `text/csv; charset=utf-8`, вложение; 400 | UTF-8 с BOM, разделитель `;`, суммы в сомах с запятой, время по Бишкеку, ячейки защищены от формул ([csv](../../apps/web/src/lib/csv.ts)); счета по дате выпуска, оплаты по дате выписки, до 10 000 строк |

# Каталог документов

Статус: автоматически построенная навигация. Начать работу помогает [основной индекс](README.md); этот каталог позволяет найти остальные материалы.

Категория определяется путём и явным статусом документа, а не оценкой достоверности содержания. Метод и дату наблюдения читать в самом документе; отсутствие даты не означает свежую проверку. Каталоги первичных evidence и визуальных baseline не обходятся: читать их через handoff по выбранному вопросу.

Генератор: `node scripts/generate-docs-catalog.mjs --write`; проверка: `node scripts/generate-docs-catalog.mjs --check`. Новые Markdown-файлы в корне, docs, apps, packages и supabase обнаруживаются автоматически; зависимости, build output и локальная .expo исключены.

## Руководства и справочники

Документов: 144.

| Документ | Путь |
| --- | --- |
| [HTTP API Kelchi](../API_DOCUMENTATION.md) | `API_DOCUMENTATION.md` |
| [Проверки API и сервисов](../API_TESTING.md) | `API_TESTING.md` |
| [Contributing To Kelchi](../CONTRIBUTING.md) | `CONTRIBUTING.md` |
| [Cron: Vercel, выполнение и восстановление](../CRON_SETUP.md) | `CRON_SETUP.md` |
| [Хранение, очистка и анонимизация данных](../DATA_RETENTION.md) | `DATA_RETENTION.md` |
| [Генератор API-заготовки](../DX_GENERATORS.md) | `DX_GENERATORS.md` |
| [E2E-проверки WEB](../E2E_TESTING.md) | `E2E_TESTING.md` |
| [Переменные окружения Kelchi](../ENV_GUIDE.md) | `ENV_GUIDE.md` |
| [Настройка среды Kelchi](../GETTING_STARTED.md) | `GETTING_STARTED.md` |
| [HOWTO: добавить новую сущность (пример: `Coupons`)](../HOWTO_NEW_ENTITY_COUPONS.md) | `HOWTO_NEW_ENTITY_COUPONS.md` |
| [Kelchi — продукты и их назначение](../KEZEK_PRODUCTS.md) | `KEZEK_PRODUCTS.md` |
| [Health checks и уведомления об ошибках](../MONITORING_AND_ALERTS.md) | `MONITORING_AND_ALERTS.md` |
| [API-метрики, финансовые логи и бизнес-аналитика](../MONITORING_AND_ANALYTICS.md) | `MONITORING_AND_ANALYTICS.md` |
| [Предпочтения и доставка уведомлений](../NOTIFICATIONS_PREFERENCES.md) | `NOTIFICATIONS_PREFERENCES.md` |
| [Измерение производительности](../PERFORMANCE_MONITORING.md) | `PERFORMANCE_MONITORING.md` |
| [Архитектура Kelchi](../PROJECT_DOCUMENTATION.md) | `PROJECT_DOCUMENTATION.md` |
| [Ограничение частоты API-запросов](../RATE_LIMITING.md) | `RATE_LIMITING.md` |
| [Kelchi](../README.md) | `README.md` |
| [Staging-окружение](../STAGING_ENVIRONMENT.md) | `STAGING_ENVIRONMENT.md` |
| [Swagger и OpenAPI в Kelchi](../SWAGGER_SETUP.md) | `SWAGGER_SETUP.md` |
| [Kelchi — функциональная модель системы](../SYSTEM_FEATURES_DOCUMENTATION.md) | `SYSTEM_FEATURES_DOCUMENTATION.md` |
| [Telegram: реализованные сценарии и настройка](../TELEGRAM_AUTH_IMPLEMENTATION.md) | `TELEGRAM_AUTH_IMPLEMENTATION.md` |
| [Проверки Kelchi](../TESTING_GUIDE.md) | `TESTING_GUIDE.md` |
| [WhatsApp: конфигурация текущих интеграций](../WHATSAPP_SETUP.md) | `WHATSAPP_SETUP.md` |
| [Конфигурация мобильного приложения](../apps/mobile/ENV_SETUP.md) | `apps/mobile/ENV_SETUP.md` |
| [Учётная запись Expo](../apps/mobile/EXPO_LOGIN.md) | `apps/mobile/EXPO_LOGIN.md` |
| [Отладка мобильного приложения](../apps/mobile/HOW_TO_DEBUG.md) | `apps/mobile/HOW_TO_DEBUG.md` |
| [Kelchi Mobile](../apps/mobile/README.md) | `apps/mobile/README.md` |
| [Smoke-сценарии mobile](../apps/mobile/SMOKE_TESTS.md) | `apps/mobile/SMOKE_TESTS.md` |
| [Проверки мобильного приложения](../apps/mobile/TESTING.md) | `apps/mobile/TESTING.md` |
| [Диагностика мобильного приложения](../apps/mobile/TROUBLESHOOTING.md) | `apps/mobile/TROUBLESHOOTING.md` |
| [Переводы мобильного приложения](../apps/mobile/src/i18n/README.md) | `apps/mobile/src/i18n/README.md` |
| [Отладка производительности web](../apps/web/PERFORMANCE_DEBUGGING.md) | `apps/web/PERFORMANCE_DEBUGGING.md` |
| [Kelchi Web](../apps/web/README.md) | `apps/web/README.md` |
| [Playwright reference](../apps/web/e2e/README.md) | `apps/web/e2e/README.md` |
| [Локальный справочник API-тестов](../apps/web/src/__tests__/api/TESTING_GUIDE.md) | `apps/web/src/__tests__/api/TESTING_GUIDE.md` |
| [Структура модульных словарей](../apps/web/src/app/_components/i18n/dictionaries/README.md) | `apps/web/src/app/_components/i18n/dictionaries/README.md` |
| [Dashboard UI Kit](../apps/web/src/components/dashboard/README.md) | `apps/web/src/components/dashboard/README.md` |
| [Форматы ответов API](../apps/web/src/lib/API_ERROR_FORMATS.md) | `apps/web/src/lib/API_ERROR_FORMATS.md` |
| [Проверка доступа в HTTP-обработчике](../apps/web/src/lib/AUTH_CHECK_GUIDE.md) | `apps/web/src/lib/AUTH_CHECK_GUIDE.md` |
| [Обработка ошибок HTTP](../apps/web/src/lib/ERROR_HANDLING_GUIDE.md) | `apps/web/src/lib/ERROR_HANDLING_GUIDE.md` |
| [HOWTO: новый API endpoint](../apps/web/src/lib/HOWTO_NEW_API_ENDPOINT.md) | `apps/web/src/lib/HOWTO_NEW_API_ENDPOINT.md` |
| [Политика логирования](../apps/web/src/lib/LOGGING_POLICY.md) | `apps/web/src/lib/LOGGING_POLICY.md` |
| [Маскирование и ограничения логов](../apps/web/src/lib/LOGGING_SECURITY.md) | `apps/web/src/lib/LOGGING_SECURITY.md` |
| [Персональные данные: границы реализации](../apps/web/src/lib/SECURITY.md) | `apps/web/src/lib/SECURITY.md` |
| [Finance Domain — слой совместимости web](../apps/web/src/lib/financeDomain/README.md) | `apps/web/src/lib/financeDomain/README.md` |
| [Уведомления о бронировании](../apps/web/src/lib/notifications/README.md) | `apps/web/src/lib/notifications/README.md` |
| [Валидация данных в API Routes](../apps/web/src/lib/validation/README.md) | `apps/web/src/lib/validation/README.md` |
| [Синхронизация типов и схем](../apps/web/src/lib/validation/README_TYPES.md) | `apps/web/src/lib/validation/README_TYPES.md` |
| [Администратор салона](ADMINISTRATOR.md) | `docs/ADMINISTRATOR.md` |
| [Application anti-abuse policy](APPLICATION_ANTI_ABUSE_POLICY.md) | `docs/APPLICATION_ANTI_ABUSE_POLICY.md` |
| [Для кого: услуги и салоны для женщин и для мужчин](AUDIENCE_SPLIT.md) | `docs/AUDIENCE_SPLIT.md` |
| [Критический аудит проекта, 21 декабря 2026](AUDIT_2026-12-21.md) | `docs/AUDIT_2026-12-21.md` |
| [Отмена и перенос записи салоном: причина и история](BOOKING_CANCELLATION.md) | `docs/BOOKING_CANCELLATION.md` |
| [Реестр багов](BUGS.md) | `docs/BUGS.md` |
| [Разделы кабинета: владелец скрывает ненужное](BUSINESS_SECTIONS.md) | `docs/BUSINESS_SECTIONS.md` |
| [Модель работы с датами](DATE_HANDLING_MODEL.md) | `docs/DATE_HANDLING_MODEL.md` |
| [Известные риски дат и периодов](DATE_HANDLING_RISKS.md) | `docs/DATE_HANDLING_RISKS.md` |
| [Каталог документов](DOCUMENTATION_MAP.md) | `docs/DOCUMENTATION_MAP.md` |
| [Адрес сайта: потеря kezek.kg и переезд на kelchi.kg](DOMAIN_LOSS_RUNBOOK.md) | `docs/DOMAIN_LOSS_RUNBOOK.md` |
| [Инженерные проблемы Kezek](ENGINEERING_FINDINGS.md) | `docs/ENGINEERING_FINDINGS.md` |
| [Страница «Пример»](EXAMPLE_PLACE.md) | `docs/EXAMPLE_PLACE.md` |
| [Явные расписания сотрудников — состояние реализации](EXPLICIT_STAFF_SCHEDULES.md) | `docs/EXPLICIT_STAFF_SCHEDULES.md` |
| [Избранное](FAVORITES.md) | `docs/FAVORITES.md` |
| [Финансовый API: навигация по исходникам](FINANCE_API.md) | `docs/FINANCE_API.md` |
| [Правила финансов Kelchi](FINANCE_RULES.md) | `docs/FINANCE_RULES.md` |
| [Подарочные сертификаты на сумму](GIFT_CERTIFICATES.md) | `docs/GIFT_CERTIFICATES.md` |
| [Глоссарий Kelchi](GLOSSARY.md) | `docs/GLOSSARY.md` |
| [Помощь: инструкции для всех ролей](HELP.md) | `docs/HELP.md` |
| [Локальная проверка Telegram](LOCAL_TELEGRAM_TESTING.md) | `docs/LOCAL_TELEGRAM_TESTING.md` |
| [Карта](MAP.md) | `docs/MAP.md` |
| [Mobile Google Auth: конфигурация приложения и среды](MOBILE_GOOGLE_AUTH_EPIC2_CONFIG.md) | `docs/MOBILE_GOOGLE_AUTH_EPIC2_CONFIG.md` |
| [Mobile Google Auth: rollout и разбор отказов](MOBILE_GOOGLE_AUTH_ROLLOUT_RUNBOOK.md) | `docs/MOBILE_GOOGLE_AUTH_ROLLOUT_RUNBOOK.md` |
| [Mobile WhatsApp: подключение provider-конфигурации](MOBILE_WHATSAPP_PROVIDER_SETUP.md) | `docs/MOBILE_WHATSAPP_PROVIDER_SETUP.md` |
| [Module Boundaries](MODULE_BOUNDARIES.md) | `docs/MODULE_BOUNDARIES.md` |
| [Первая задача разработчика](ONBOARDING.md) | `docs/ONBOARDING.md` |
| [Эксплуатация Kelchi](OPERATIONS.md) | `docs/OPERATIONS.md` |
| [Взгляд со стороны, 23 декабря 2026](OUTSIDE_REVIEW_2026-12-23.md) | `docs/OUTSIDE_REVIEW_2026-12-23.md` |
| [Действия владельца](OWNER_ACTIONS.md) | `docs/OWNER_ACTIONS.md` |
| [Настройки, которые делает владелец](OWNER_SETUP.md) | `docs/OWNER_SETUP.md` |
| [Повторный глубокий анализ проекта — 17 ноября 2026](PROJECT_REVIEW_2026-11-17.md) | `docs/PROJECT_REVIEW_2026-11-17.md` |
| [Ревью проекта 2026-11-25: серьёзные баги и что мешает считать проект готовым](PROJECT_REVIEW_2026-11-25.md) | `docs/PROJECT_REVIEW_2026-11-25.md` |
| [Текущее состояние Kelchi](PROJECT_STATUS.md) | `docs/PROJECT_STATUS.md` |
| [Как считается рейтинг в Kelchi](RATINGS_HOW_IT_WORKS.md) | `docs/RATINGS_HOW_IT_WORKS.md` |
| [Рейтинги v2: отзывы для клиентов, индекс для владельца, рейтинг мастеров](RATINGS_V2.md) | `docs/RATINGS_V2.md` |
| [Документация Kelchi](README.md) | `docs/README.md` |
| [«Записаться снова»](REBOOK.md) | `docs/REBOOK.md` |
| [Ресепшен: планшет в салоне](RECEPTION_DESK.md) | `docs/RECEPTION_DESK.md` |
| [Пора вернуться: напоминание о повторном визите](RETURN_REMINDERS.md) | `docs/RETURN_REMINDERS.md` |
| [Просьба об отзыве после визита](REVIEW_REQUESTS.md) | `docs/REVIEW_REQUESTS.md` |
| [Руководства: выкатка, миграция, откат, сбой](RUNBOOKS.md) | `docs/RUNBOOKS.md` |
| [Заголовки безопасности веб-приложения](SECURITY_HEADERS.md) | `docs/SECURITY_HEADERS.md` |
| [Service client и граница бизнеса](SERVICE_CLIENT_USAGE_GUIDE.md) | `docs/SERVICE_CLIENT_USAGE_GUIDE.md` |
| [«Как рассказать клиентам»](SHARE_WITH_CLIENTS.md) | `docs/SHARE_WITH_CLIENTS.md` |
| [Вход и привязка аккаунтов](SIGN_IN.md) | `docs/SIGN_IN.md` |
| [Начать за 10 минут](START_HERE.md) | `docs/START_HERE.md` |
| [Доступ к Supabase из сетей, где он заблокирован (R25-31)](SUPABASE_ACCESS_OPTIONS.md) | `docs/SUPABASE_ACCESS_OPTIONS.md` |
| [Подключение другого Telegram к текущему профилю](TELEGRAM_PROFILE_LINK.md) | `docs/TELEGRAM_PROFILE_LINK.md` |
| [Telegram bot login с привязкой к браузеру](TELEGRAM_WEB_LOGIN.md) | `docs/TELEGRAM_WEB_LOGIN.md` |
| [UI Definition Of Done](UI_DEFINITION_OF_DONE.md) | `docs/UI_DEFINITION_OF_DONE.md` |
| [UI System Foundation](UI_SYSTEM_FOUNDATION.md) | `docs/UI_SYSTEM_FOUNDATION.md` |
| [Сохранённый выбор бизнеса: user_current_business](USER_CURRENT_BUSINESS_INVARIANTS.md) | `docs/USER_CURRENT_BUSINESS_INVARIANTS.md` |
| [Живая очередь и запись на время](WALK_IN_QUEUE.md) | `docs/WALK_IN_QUEUE.md` |
| [WhatsApp mobile auth: события, SQL и предлагаемые alerts](WHATSAPP_MOBILE_ALERTS_DASHBOARD.md) | `docs/WHATSAPP_MOBILE_ALERTS_DASHBOARD.md` |
| [Аналитика платформы для суперадмина: «Запуск» и «Воронка»](analytics/ADMIN_LAUNCH.md) | `docs/analytics/ADMIN_LAUNCH.md` |
| [Отчёты владельца](analytics/REPORTS.md) | `docs/analytics/REPORTS.md` |
| [API: административные операции](api/ADMIN_API.md) | `docs/api/ADMIN_API.md` |
| [API: аутентификация, администрирование и интеграции](api/AUTH_AND_INTEGRATIONS.md) | `docs/api/AUTH_AND_INTEGRATIONS.md` |
| [API: бронирования, филиалы, услуги, отзывы и профиль](api/BOOKING_AND_CATALOG.md) | `docs/api/BOOKING_AND_CATALOG.md` |
| [API бизнес-процессов, расписаний и пакетов](api/BUSINESS_WORKFLOWS.md) | `docs/api/BUSINESS_WORKFLOWS.md` |
| [API: клиентские сценарии и дополнительные способы входа](api/CLIENT_AND_AUTH_FLOWS.md) | `docs/api/CLIENT_AND_AUTH_FLOWS.md` |
| [Служебные маршруты, телеметрия и дополнительная конфигурация](api/OPERATIONS_AND_TELEMETRY.md) | `docs/api/OPERATIONS_AND_TELEMETRY.md` |
| [Полный каталог HTTP-маршрутов](api/ROUTE_CATALOG.md) | `docs/api/ROUTE_CATALOG.md` |
| [API сотрудников, смен и финансов](api/STAFF_AND_FINANCE.md) | `docs/api/STAFF_AND_FINANCE.md` |
| [История планов и аудитов Kezek](archive/README.md) | `docs/archive/README.md` |
| [ИИ-помощник «Помощник» (v1, 30 декабря 2026; v2 — запись из чата, 31 декабря 2026; v3 — «Записаться в чате» для клиентов)](assistant/ASSISTANT.md) | `docs/assistant/ASSISTANT.md` |
| [«Запись через Telegram» (ИИ-ассистент v5)](assistant/TELEGRAM_ASSISTANT.md) | `docs/assistant/TELEGRAM_ASSISTANT.md` |
| [«Запись через WhatsApp» (ИИ-ассистент v4)](assistant/WHATSAPP_ASSISTANT.md) | `docs/assistant/WHATSAPP_ASSISTANT.md` |
| [Тарифы Kelchi для бизнесов — правила и устройство](billing/TARIFFS.md) | `docs/billing/TARIFFS.md` |
| [Kezek: рынок и тарифная модель для бизнеса](billing/research/01_market_and_tariffs.md) | `docs/billing/research/01_market_and_tariffs.md` |
| [Юридическая записка: платные тарифы Kezek для бизнеса](billing/research/02_legal_memo.md) | `docs/billing/research/02_legal_memo.md` |
| [Kezek: подписки (тарифы) — налоги, документы, учёт, спецификация данных](billing/research/03_accounting.md) | `docs/billing/research/03_accounting.md` |
| [Имя и знак Kelchi](brand/README.md) | `docs/brand/README.md` |
| [Администратор бизнеса и общий ноутбук «Ресепшен»](design/ADMIN_AND_RECEPTION.md) | `docs/design/ADMIN_AND_RECEPTION.md` |
| [Client design direction (app and website)](design/CLIENT_DESIGN_DIRECTION.md) | `docs/design/CLIENT_DESIGN_DIRECTION.md` |
| [Client redesign plan — work packages](design/CLIENT_REDESIGN_PLAN.md) | `docs/design/CLIENT_REDESIGN_PLAN.md` |
| [Ресепшен: планшет в салоне и телефон клиента](design/RECEPTION_BY_QR.md) | `docs/design/RECEPTION_BY_QR.md` |
| [График работы в Kelchi: разбор и предложение](design/SCHEDULE_SIMPLIFICATION.md) | `docs/design/SCHEDULE_SIMPLIFICATION.md` |
| [«Итоги недели» — еженедельная сводка владельцу (31 декабря 2026)](digest/WEEKLY_DIGEST.md) | `docs/digest/WEEKLY_DIGEST.md` |
| [Публичная оферта для бизнесов (тарифы Kelchi) — черновик](legal/BUSINESS_OFFER_DRAFT.md) | `docs/legal/BUSINESS_OFFER_DRAFT.md` |
| [Тексты согласий Kelchi — черновик](legal/CONSENT_DRAFT.md) | `docs/legal/CONSENT_DRAFT.md` |
| [Политика конфиденциальности Kelchi — черновик](legal/PRIVACY_DRAFT.md) | `docs/legal/PRIVACY_DRAFT.md` |
| [Правила тарифов и оплаты Kelchi — черновик](legal/TARIFF_RULES_DRAFT.md) | `docs/legal/TARIFF_RULES_DRAFT.md` |
| [Условия использования Kelchi — черновик](legal/TERMS_DRAFT.md) | `docs/legal/TERMS_DRAFT.md` |
| [Kelchi: store listings and launch copy](marketing/STORE_LISTINGS.md) | `docs/marketing/STORE_LISTINGS.md` |
| [Mobile UI guide](mobile/UI_GUIDE.md) | `docs/mobile/UI_GUIDE.md` |
| [@core-domain](../packages/core-domain/README.md) | `packages/core-domain/README.md` |
| [Booking Domain Module](../packages/core-domain/src/booking/README.md) | `packages/core-domain/src/booking/README.md` |
| [Schedule Domain Module](../packages/core-domain/src/schedule/README.md) | `packages/core-domain/src/schedule/README.md` |
| [Shared Client Package](../packages/shared-client/README.md) | `packages/shared-client/README.md` |
| [Миграции БД: порядок работы и исторические ссылки](../supabase/APPLY_MIGRATIONS.md) | `supabase/APPLY_MIGRATIONS.md` |
| [Резервное копирование и восстановление](../supabase/BACKUP_AND_RESTORE.md) | `supabase/BACKUP_AND_RESTORE.md` |
| [Supabase: схема и подготовка окружения](../supabase/README.md) | `supabase/README.md` |
| [SQL scenarios: scope и ограничения](../supabase/TESTING.md) | `supabase/TESTING.md` |

## Архитектурные решения и сценарии

Документов: 11.

| Документ | Путь |
| --- | --- |
| [ADR: какой бизнес открыт в кабинете](BIZ_CONTEXT_RESOLVER_ADR.md) | `docs/BIZ_CONTEXT_RESOLVER_ADR.md` |
| [ADR: Mobile Google Auth Without Web Callback](MOBILE_GOOGLE_AUTH_ADR.md) | `docs/MOBILE_GOOGLE_AUTH_ADR.md` |
| [MOBILE_WHATSAPP_AUTH_ADR](MOBILE_WHATSAPP_AUTH_ADR.md) | `docs/MOBILE_WHATSAPP_AUTH_ADR.md` |
| [Mobile WhatsApp: проверка замены OTP-шаблона](MOBILE_WHATSAPP_AUTH_TEMPLATE_MIGRATION_CHECKLIST.md) | `docs/MOBILE_WHATSAPP_AUTH_TEMPLATE_MIGRATION_CHECKLIST.md` |
| [Сценарии тестирования переключения ролей](ROLE_SWITCHING_TEST_SCENARIOS.md) | `docs/ROLE_SWITCHING_TEST_SCENARIOS.md` |
| [Комплексы услуг (запись на несколько услуг за один визит) — описание фичи и план реализации](SERVICE_COMPLEXES_FEATURE.md) | `docs/SERVICE_COMPLEXES_FEATURE.md` |
| [Абонементы и пакеты визитов — описание фичи и план реализации](SUBSCRIPTIONS_AND_PACKAGES_FEATURE.md) | `docs/SUBSCRIPTIONS_AND_PACKAGES_FEATURE.md` |
| [TELEGRAM_LINKING_ADR](TELEGRAM_LINKING_ADR.md) | `docs/TELEGRAM_LINKING_ADR.md` |
| [UI Acceptance Checklist](UI_ACCEPTANCE_CHECKLIST.md) | `docs/UI_ACCEPTANCE_CHECKLIST.md` |
| [Design: (A) cancelling a client's booking, (B) switching sections off](design/CANCELLATION_AND_SECTIONS_DESIGN.md) | `docs/design/CANCELLATION_AND_SECTIONS_DESIGN.md` |
| [Проверка финальной сборки приложения](mobile/BUILD_CHECKLIST.md) | `docs/mobile/BUILD_CHECKLIST.md` |

## Исторические планы и отчёты

Документов: 66.

| Документ | Путь |
| --- | --- |
| [CHANGELOG.md — история значимых изменений Kezek](../CHANGELOG.md) | `CHANGELOG.md` |
| [План покрытия тестами API Routes](../apps/web/src/__tests__/api/TEST_COVERAGE_PLAN.md) | `apps/web/src/__tests__/api/TEST_COVERAGE_PLAN.md` |
| [Аудит проверки прав доступа в API endpoints](../apps/web/src/lib/API_AUTH_AUDIT.md) | `apps/web/src/lib/API_AUTH_AUDIT.md` |
| [Рефакторинг дублирования кода](../apps/web/src/lib/DUPLICATION_REFACTORING.md) | `apps/web/src/lib/DUPLICATION_REFACTORING.md` |
| [Kezek: анализ продукта и план подготовки к Build Global](PRODUCT_AND_HACKATHON_PLAN_2026-10-07.md) | `docs/PRODUCT_AND_HACKATHON_PLAN_2026-10-07.md` |
| [История включения расписаний: 1–9 октября 2026](SCHEDULE_REMOTE_ROLLOUT.md) | `docs/SCHEDULE_REMOTE_ROLLOUT.md` |
| [Исторический откат расписаний: 18 сентября 2026](STAFF_SCHEDULE_ROLLBACK.md) | `docs/STAFF_SCHEDULE_ROLLBACK.md` |
| [Аудит доступности (a11y)](archive/A11Y_AUDIT_PAGES.md) | `docs/archive/A11Y_AUDIT_PAGES.md` |
| [Accessibility Audit (UI-27)](archive/A11Y_AUDIT_UI27.md) | `docs/archive/A11Y_AUDIT_UI27.md` |
| [Сравнение страниц `/staff/finance` и `/dashboard/staff/id/finance` (архив)](archive/COMPARISON_STAFF_FINANCE_PAGES.md) | `docs/archive/COMPARISON_STAFF_FINANCE_PAGES.md` |
| [Миграция console.log на безопасное логирование (архив)](archive/CONSOLE_LOG_MIGRATION.md) | `docs/archive/CONSOLE_LOG_MIGRATION.md` |
| [Прогресс миграции console.log (архив)](archive/CONSOLE_LOG_MIGRATION_PROGRESS.md) | `docs/archive/CONSOLE_LOG_MIGRATION_PROGRESS.md` |
| [Kezek — дорожная карта улучшений](archive/IMPROVEMENT_TASKS.md) | `docs/archive/IMPROVEMENT_TASKS.md` |
| [Проблемы на страницах `/staff/finance` и `/dashboard/staff/id/finance` (архив)](archive/ISSUES_STAFF_FINANCE_PAGES.md) | `docs/archive/ISSUES_STAFF_FINANCE_PAGES.md` |
| [Резюме миграции console.log на безопасное логирование (архив)](archive/MIGRATION_SUMMARY.md) | `docs/archive/MIGRATION_SUMMARY.md` |
| [Действия владельца: сделано](archive/OWNER_ACTIONS_DONE.md) | `docs/archive/OWNER_ACTIONS_DONE.md` |
| [Задачи рефакторинга и упрощения кода](archive/REFACTOR_TASKS.md) | `docs/archive/REFACTOR_TASKS.md` |
| [Задачи по улучшению Kezek](archive/TASKS.md) | `docs/archive/TASKS.md` |
| [Карта филиалов для клиентов — план реализации](archive/plans/BRANCHES_MAP_FEATURE_PLAN.md) | `docs/archive/plans/BRANCHES_MAP_FEATURE_PLAN.md` |
| [Витрина бизнес‑аналитики и конверсионных метрик](archive/plans/BUSINESS_ANALYTICS_DASHBOARD_PLAN.md) | `docs/archive/plans/BUSINESS_ANALYTICS_DASHBOARD_PLAN.md` |
| [Аудит терминологии кабинетов в UI](archive/plans/CABINET_TERMINOLOGY_AUDIT.md) | `docs/archive/plans/CABINET_TERMINOLOGY_AUDIT.md` |
| [Cleanup And Next Phase Plan](archive/plans/CLEANUP_AND_NEXT_PHASE_PLAN.md) | `docs/archive/plans/CLEANUP_AND_NEXT_PHASE_PLAN.md` |
| [Глубокий анализ проекта Kezek - Проблемы и оптимизации](archive/plans/DEEP_ANALYSIS_ISSUES.md) | `docs/archive/plans/DEEP_ANALYSIS_ISSUES.md` |
| [DEEP_CODE_REVIEW_2026-02-26](archive/plans/DEEP_CODE_REVIEW_2026-02-26.md) | `docs/archive/plans/DEEP_CODE_REVIEW_2026-02-26.md` |
| [Domain Expansion Plan](archive/plans/DOMAIN_EXPANSION_PLAN.md) | `docs/archive/plans/DOMAIN_EXPANSION_PLAN.md` |
| [План эволюционных улучшений Kezek (i18n, UX, дашборд)](archive/plans/EVOLUTION_I18N_UX_PLAN.md) | `docs/archive/plans/EVOLUTION_I18N_UX_PLAN.md` |
| [План эволюционных технических улучшений Kezek (архитектура, DX, мониторинг, mobile)](archive/plans/EVOLUTION_TECH_PLAN.md) | `docs/archive/plans/EVOLUTION_TECH_PLAN.md` |
| [Feature Matrix — карта модулей Kezek](archive/plans/FEATURE_MATRIX.md) | `docs/archive/plans/FEATURE_MATRIX.md` |
| [Задачи: дебаунс-сохранение клиентов смены (batch save)](archive/plans/FINANCE_DEBOUNCE_SAVE_TASKS.md) | `docs/archive/plans/FINANCE_DEBOUNCE_SAVE_TASKS.md` |
| [FINANCE_DOMAIN_TASKS](archive/plans/FINANCE_DOMAIN_TASKS.md) | `docs/archive/plans/FINANCE_DOMAIN_TASKS.md` |
| [Задачи по улучшению раздела финансов](archive/plans/FINANCE_IMPROVEMENTS_TASKS.md) | `docs/archive/plans/FINANCE_IMPROVEMENTS_TASKS.md` |
| [Оптимизация производительности раздела «Финансы»](archive/plans/FINANCE_PERFORMANCE_TASKS.md) | `docs/archive/plans/FINANCE_PERFORMANCE_TASKS.md` |
| [UX выбора кабинета при первом входе (несколько ролей)](archive/plans/FIRST_LOGIN_ROLE_SELECTION_UX.md) | `docs/archive/plans/FIRST_LOGIN_ROLE_SELECTION_UX.md` |
| [Первый запуск: маршрут по документации](archive/plans/FIRST_RUN_WALKTHROUGH.md) | `docs/archive/plans/FIRST_RUN_WALKTHROUGH.md` |
| [Аудит мест форматирования (даты, время, цены)](archive/plans/FORMATTING_AUDIT.md) | `docs/archive/plans/FORMATTING_AUDIT.md` |
| [Задачи на будущее: максимальное улучшение проекта и кода](archive/plans/FUTURE_IMPROVEMENTS_TASKS.md) | `docs/archive/plans/FUTURE_IMPROVEMENTS_TASKS.md` |
| [Mobile Architecture Hardening Plan](archive/plans/MOBILE_ARCHITECTURE_HARDENING_PLAN.md) | `docs/archive/plans/MOBILE_ARCHITECTURE_HARDENING_PLAN.md` |
| [История UI и UX задач](archive/plans/MOBILE_AUTH_WEB_PARITY_IMPLEMENTATION_PLAN.md) | `docs/archive/plans/MOBILE_AUTH_WEB_PARITY_IMPLEMENTATION_PLAN.md` |
| [Mobile Bugfix Tasks (2026-05-19)](archive/plans/MOBILE_BUGFIX_TASKS_2026-05-19.md) | `docs/archive/plans/MOBILE_BUGFIX_TASKS_2026-05-19.md` |
| [Mobile Google Auth Decoupling Tasks](archive/plans/MOBILE_GOOGLE_AUTH_DECOUPLING_TASKS.md) | `docs/archive/plans/MOBILE_GOOGLE_AUTH_DECOUPLING_TASKS.md` |
| [Дизайн базового оффлайн‑режима для мобильного приложения (MOB-2)](archive/plans/MOBILE_OFFLINE_DESIGN.md) | `docs/archive/plans/MOBILE_OFFLINE_DESIGN.md` |
| [Карта мобильных сценариев (MOB-1)](archive/plans/MOBILE_SCENARIOS.md) | `docs/archive/plans/MOBILE_SCENARIOS.md` |
| [История UI и UX задач](archive/plans/MOBILE_UI_UX_DEEP_ANALYSIS_AND_FIX_PLAN.md) | `docs/archive/plans/MOBILE_UI_UX_DEEP_ANALYSIS_AND_FIX_PLAN.md` |
| [История UI и UX задач](archive/plans/MOBILE_WHATSAPP_AUTH_TASKS.md) | `docs/archive/plans/MOBILE_WHATSAPP_AUTH_TASKS.md` |
| [MULTI_BUSINESS_SELECTION_PLAN](archive/plans/MULTI_BUSINESS_SELECTION_PLAN.md) | `docs/archive/plans/MULTI_BUSINESS_SELECTION_PLAN.md` |
| [UX при нескольких ролях у пользователя](archive/plans/MULTI_ROLE_UX_SCENARIOS.md) | `docs/archive/plans/MULTI_ROLE_UX_SCENARIOS.md` |
| [OWNER_CABINET_RISKS_AND_IMPROVEMENTS_TASKS](archive/plans/OWNER_CABINET_RISKS_AND_IMPROVEMENTS_TASKS.md) | `docs/archive/plans/OWNER_CABINET_RISKS_AND_IMPROVEMENTS_TASKS.md` |
| [Project Improvement Plan](archive/plans/PROJECT_IMPROVEMENT_PLAN.md) | `docs/archive/plans/PROJECT_IMPROVEMENT_PLAN.md` |
| [Project Improvement Progress 2026-03-30](archive/plans/PROJECT_IMPROVEMENT_PROGRESS_2026-03-30.md) | `docs/archive/plans/PROJECT_IMPROVEMENT_PROGRESS_2026-03-30.md` |
| [Проблемы и оптимизации проекта Kezek](archive/plans/PROJECT_REVIEW.md) | `docs/archive/plans/PROJECT_REVIEW.md` |
| [Project Review Action Tasks 2026-03-30](archive/plans/PROJECT_REVIEW_ACTION_TASKS_2026-03-30.md) | `docs/archive/plans/PROJECT_REVIEW_ACTION_TASKS_2026-03-30.md` |
| [RATINGS_IMPROVEMENTS_TASKS](archive/plans/RATINGS_IMPROVEMENTS_TASKS.md) | `docs/archive/plans/RATINGS_IMPROVEMENTS_TASKS.md` |
| [RATING_SYSTEM_ISSUES_AND_PLAN](archive/plans/RATING_SYSTEM_ISSUES_AND_PLAN.md) | `docs/archive/plans/RATING_SYSTEM_ISSUES_AND_PLAN.md` |
| [resolveBizContextForManagers: сценарии и план рефакторинга](archive/plans/RESOLVE_BIZ_CONTEXT_SCENARIOS_AND_REFACTOR.md) | `docs/archive/plans/RESOLVE_BIZ_CONTEXT_SCENARIOS_AND_REFACTOR.md` |
| [Отчет об аудите и усилении RLS политик](archive/plans/RLS_AUDIT_REPORT.md) | `docs/archive/plans/RLS_AUDIT_REPORT.md` |
| [Аудит: дублирование логики ролей и выбора бизнеса](archive/plans/ROLES_AND_BUSINESS_SELECTION_AUDIT.md) | `docs/archive/plans/ROLES_AND_BUSINESS_SELECTION_AUDIT.md` |
| [Аудит: Service client без RLS и фильтры по biz_id](archive/plans/SERVICE_CLIENT_AND_BIZ_FILTERS_AUDIT.md) | `docs/archive/plans/SERVICE_CLIENT_AND_BIZ_FILTERS_AUDIT.md` |
| [Задачи по упрощению проекта (Simplification Tasks)](archive/plans/SIMPLIFICATION_TASKS.md) | `docs/archive/plans/SIMPLIFICATION_TASKS.md` |
| [Staff Bookings — поддержка комплексных услуг](archive/plans/STAFF_BOOKINGS_COMPLEX_SERVICES_TASKS.md) | `docs/archive/plans/STAFF_BOOKINGS_COMPLEX_SERVICES_TASKS.md` |
| [Supabase production fix plan](archive/plans/SUPABASE_PRODUCTION_FIX_PLAN.md) | `docs/archive/plans/SUPABASE_PRODUCTION_FIX_PLAN.md` |
| [System‑wide analytics для суперадмина (черновик плана)](archive/plans/SYSTEM_ANALYTICS_SUPERADMIN_PLAN.md) | `docs/archive/plans/SYSTEM_ANALYTICS_SUPERADMIN_PLAN.md` |
| [История UI и UX задач](archive/plans/TELEGRAM_MOBILE_DEEPLINK_TASKS.md) | `docs/archive/plans/TELEGRAM_MOBILE_DEEPLINK_TASKS.md` |
| [История UI и UX задач](archive/plans/UI_UX_IMPROVEMENTS.md) | `docs/archive/plans/UI_UX_IMPROVEMENTS.md` |
| [История UI и UX задач](archive/plans/UI_UX_REDESIGN_ROADMAP.md) | `docs/archive/plans/UI_UX_REDESIGN_ROADMAP.md` |
| [Web Presentation Hardening Plan](archive/plans/WEB_PRESENTATION_HARDENING_PLAN.md) | `docs/archive/plans/WEB_PRESENTATION_HARDENING_PLAN.md` |
| [Web WhatsApp Auth Parity Tasks](archive/plans/WEB_WHATSAPP_AUTH_PARITY_TASKS.md) | `docs/archive/plans/WEB_WHATSAPP_AUTH_PARITY_TASKS.md` |

## Учёт проверок и передача кампаний

Документов: 13.

| Документ | Путь |
| --- | --- |
| [SCENARIO_TEST_REGISTRY](../SCENARIO_TEST_REGISTRY.md) | `SCENARIO_TEST_REGISTRY.md` |
| [MANUAL_TESTING_TRACKER](MANUAL_TESTING_TRACKER.md) | `docs/MANUAL_TESTING_TRACKER.md` |
| [MOBILE_BUG_REGISTRY](MOBILE_BUG_REGISTRY.md) | `docs/MOBILE_BUG_REGISTRY.md` |
| [MOBILE_TESTING_AREAS_CATALOG](MOBILE_TESTING_AREAS_CATALOG.md) | `docs/MOBILE_TESTING_AREAS_CATALOG.md` |
| [WEB_AGENT_HANDOFF](WEB_AGENT_HANDOFF.md) | `docs/WEB_AGENT_HANDOFF.md` |
| [WEB_BUG_REGISTRY](WEB_BUG_REGISTRY.md) | `docs/WEB_BUG_REGISTRY.md` |
| [WEB_CLOSURE_PLAN](WEB_CLOSURE_PLAN.md) | `docs/WEB_CLOSURE_PLAN.md` |
| [WEB_EVIDENCE_REVIEW](WEB_EVIDENCE_REVIEW.md) | `docs/WEB_EVIDENCE_REVIEW.md` |
| [WEB_GLOBAL_READINESS_PLAN](WEB_GLOBAL_READINESS_PLAN.md) | `docs/WEB_GLOBAL_READINESS_PLAN.md` |
| [WEB_HISTORICAL_DEFECTS](WEB_HISTORICAL_DEFECTS.md) | `docs/WEB_HISTORICAL_DEFECTS.md` |
| [WEB_LIVE_TESTING_AREAS_CATALOG](WEB_LIVE_TESTING_AREAS_CATALOG.md) | `docs/WEB_LIVE_TESTING_AREAS_CATALOG.md` |
| [WEB_VERIFICATION_METHOD](WEB_VERIFICATION_METHOD.md) | `docs/WEB_VERIFICATION_METHOD.md` |
| [WEB_VERIFICATION_REPORT](WEB_VERIFICATION_REPORT.md) | `docs/WEB_VERIFICATION_REPORT.md` |

## Инструкции работы с репозиторием

Документов: 1.

| Документ | Путь |
| --- | --- |
| [Инструкции агента](../AGENTS.md) | `AGENTS.md` |

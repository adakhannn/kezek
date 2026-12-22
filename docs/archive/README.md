# История планов и аудитов Kezek

Статус: действующий индекс истории, обновлён 22 декабря 2026.

Текущая навигация — [индекс документации](../README.md), приоритет — [текущее состояние проекта](../PROJECT_STATUS.md). Архив не назначает работы. Отметки active, completed и закрытые задачи ниже относятся к конкретной прежней волне; они не подтверждают нынешнюю безопасность, приёмку или готовность к выпуску.

## Закрытые планы и снимки

Материалы сгруппированы по теме, а не по очереди исполнения. 22 декабря 2026 закрытые планы перенесены из `docs/` в `docs/archive/plans/` (аудит D9–D20), ссылки на них переписаны. По прежним путям остались документы, на которые ссылаются код, миграции или инструкции агентов. Верхняя пометка определяет их исторический статус; исходные наблюдения и результаты не пересчитаны.

### Общие планы и архитектура

- [Обзор проекта и инженерных проблем](plans/PROJECT_REVIEW.md)
- [Проблемы из углублённого анализа](plans/DEEP_ANALYSIS_ISSUES.md)
- [Ревью кода от 26 февраля 2026](plans/DEEP_CODE_REVIEW_2026-02-26.md)
- [Прежний общий список улучшений](plans/FUTURE_IMPROVEMENTS_TASKS.md)
- [План технического развития](plans/EVOLUTION_TECH_PLAN.md)
- [Задачи по итогам ревью от 30 марта 2026](plans/PROJECT_REVIEW_ACTION_TASKS_2026-03-30.md)
- [План улучшения архитектуры проекта](plans/PROJECT_IMPROVEMENT_PLAN.md)
- [Снимок выполнения архитектурного плана от 30 марта 2026](plans/PROJECT_IMPROVEMENT_PROGRESS_2026-03-30.md)
- [Упорядочивание проекта и выбор следующего этапа](plans/CLEANUP_AND_NEXT_PHASE_PLAN.md)
- [План выделения общей доменной логики](plans/DOMAIN_EXPANSION_PLAN.md)
- [Продуктовый план и подготовка к хакатону от 7 октября 2026](../PRODUCT_AND_HACKATHON_PLAN_2026-10-07.md)
- [Задачи по упрощению проекта](plans/SIMPLIFICATION_TASKS.md)
- [Матрица функций и прежних статусов](plans/FEATURE_MATRIX.md)

### Финансы, аналитика и функции продукта

- [Риски и улучшения кабинета владельца](plans/OWNER_CABINET_RISKS_AND_IMPROVEMENTS_TASKS.md)
- [Задачи финансового домена](plans/FINANCE_DOMAIN_TASKS.md)
- [Проблемы и план развития рейтингов](plans/RATING_SYSTEM_ISSUES_AND_PLAN.md)
- [План аналитики для бизнеса](plans/BUSINESS_ANALYTICS_DASHBOARD_PLAN.md)
- [План системной аналитики для суперадминистратора](plans/SYSTEM_ANALYTICS_SUPERADMIN_PLAN.md)
- [План карты филиалов](plans/BRANCHES_MAP_FEATURE_PLAN.md)
- [План выбора между несколькими бизнесами](plans/MULTI_BUSINESS_SELECTION_PLAN.md)
- [Записи сотрудников и комплексы услуг](plans/STAFF_BOOKINGS_COMPLEX_SERVICES_TASKS.md)
- [Задачи производительности финансовых страниц](plans/FINANCE_PERFORMANCE_TASKS.md)
- [Задачи улучшения финансовых сценариев](plans/FINANCE_IMPROVEMENTS_TASKS.md)
- [Отложенное сохранение финансовых изменений](plans/FINANCE_DEBOUNCE_SAVE_TASKS.md)
- [Задачи улучшения рейтингов](plans/RATINGS_IMPROVEMENTS_TASKS.md)

### Мобильное приложение и авторизация

- [План укрепления мобильной архитектуры](plans/MOBILE_ARCHITECTURE_HARDENING_PLAN.md)
- [Анализ и план исправления мобильного интерфейса](plans/MOBILE_UI_UX_DEEP_ANALYSIS_AND_FIX_PLAN.md)
- [Мобильные исправления от 19 мая 2026](plans/MOBILE_BUGFIX_TASKS_2026-05-19.md)
- [План согласования мобильной и web-авторизации](plans/MOBILE_AUTH_WEB_PARITY_IMPLEMENTATION_PLAN.md)
- [Задачи разделения мобильного Google-входа и web-потока](plans/MOBILE_GOOGLE_AUTH_DECOUPLING_TASKS.md)
- [Задачи мобильной авторизации через WhatsApp](plans/MOBILE_WHATSAPP_AUTH_TASKS.md)
- [Задачи согласования web-авторизации через WhatsApp](plans/WEB_WHATSAPP_AUTH_PARITY_TASKS.md)
- [Задачи мобильных переходов из Telegram](plans/TELEGRAM_MOBILE_DEEPLINK_TASKS.md)

### Интерфейс, локализация и доступность

- [План развития локализации и пользовательских сценариев](plans/EVOLUTION_I18N_UX_PLAN.md)
- [Прежние улучшения интерфейса и удобства работы](plans/UI_UX_IMPROVEMENTS.md)
- [План улучшения представления WEB](plans/WEB_PRESENTATION_HARDENING_PLAN.md)
- [Дорожная карта переработки интерфейса](plans/UI_UX_REDESIGN_ROADMAP.md)
- [Аудит доступности: корневой отчёт](A11Y_AUDIT_PAGES.md)
- [Аудит доступности: отчёт в docs](A11Y_AUDIT_UI27.md)
- [Аудит терминов кабинетов](plans/CABINET_TERMINOLOGY_AUDIT.md)
- [Проект выбора кабинета при первом входе](plans/FIRST_LOGIN_ROLE_SELECTION_UX.md)
- [Сценарии нескольких ролей](plans/MULTI_ROLE_UX_SCENARIOS.md)
- [Аудит форматирования дат, времени и сумм](plans/FORMATTING_AUDIT.md)

### Доступ к данным и качество проверок

- [Аудит политик RLS](plans/RLS_AUDIT_REPORT.md)
- [План исправлений рабочего Supabase](plans/SUPABASE_PRODUCTION_FIX_PLAN.md)
- [Аудит service client и фильтрации по бизнесу](plans/SERVICE_CLIENT_AND_BIZ_FILTERS_AUDIT.md)
- [Аудит ролей и выбора бизнеса](plans/ROLES_AND_BUSINESS_SELECTION_AUDIT.md)
- [Аудит авторизации API](../../apps/web/src/lib/API_AUTH_AUDIT.md)
- [План покрытия API тестами](../../apps/web/src/__tests__/api/TEST_COVERAGE_PLAN.md)

## Ранее помещённые в архив материалы

Дополнительные снимки по прежним путям: [отчёт устранения дублирования](../../apps/web/src/lib/DUPLICATION_REFACTORING.md), [план выделения business resolver](plans/RESOLVE_BIZ_CONTEXT_SCENARIOS_AND_REFACTOR.md), [включение расписаний в октябре](../SCHEDULE_REMOTE_ROLLOUT.md), [откат расписаний в сентябре](../STAFF_SCHEDULE_ROLLBACK.md). Последние два содержат датированные первичные наблюдения; тела снимков этой редактурой не менялись.

- [Сделанные действия владельца](OWNER_ACTIONS_DONE.md)
- [Прежний указатель первого запуска](plans/FIRST_RUN_WALKTHROUGH.md)
- [Общий список прежних задач](TASKS.md)
- [Задачи рефакторинга](REFACTOR_TASKS.md)
- [Прежний список улучшений](IMPROVEMENT_TASKS.md)
- [План миграции консольного логирования](CONSOLE_LOG_MIGRATION.md)
- [Ход миграции консольного логирования](CONSOLE_LOG_MIGRATION_PROGRESS.md)
- [Сводка миграции](MIGRATION_SUMMARY.md)
- [Проблемы финансовых страниц сотрудника](ISSUES_STAFF_FINANCE_PAGES.md)
- [Сравнение финансовых страниц сотрудника](COMPARISON_STAFF_FINANCE_PAGES.md)

## История WEB-проверок

Источники приёмки, ограничения и точные указатели: [передача закрытой WEB-кампании](../WEB_AGENT_HANDOFF.md). Перечень первичных свидетельств: [указатель доказательств](../verification/README.md). Эти снимки и ledger редактурой руководств не изменяются. Читать только выбранные свидетельства по конкретному вопросу.

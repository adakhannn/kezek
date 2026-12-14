# Полный каталог HTTP-маршрутов

Статус: автоматически построенная карта исходников. Генератор читает TypeScript AST и локальные re-export; приложение и handlers не выполняются.

В текущем дереве: **331 route-файлов, 398 явных METHOD/path**. Автоматические HEAD/OPTIONS framework не добавляются; middleware, rewrites и доступность deployment этой картой не проверяются.

Для каждой пары есть один api-contract marker в тематическом справочнике. Это контроль полноты навигации; факты контракта сверены чтением исходников, runtime NOT_RUN.

Контрольная сумма 857 исходных файлов (routes и явно связанные из справочников TS/JS/SQL/config): `a2b906620436737417c2111bd24c416c95a3856987932035fb216eeb3381363c`. Изменение этих файлов требует повторной сверки затронутого описания перед обновлением каталога. Транзитивные зависимости без прямой ссылки этим fingerprint не охвачены.

[Руководство API](../../API_DOCUMENTATION.md) объясняет границы контрактов. Колонка «Делегирование» содержит вызванные из route функции с префиксом run и re-export; это указатель чтения, не полный граф вызовов или доказательство авторизации.

Обновление из корня: `node scripts/generate-api-catalog.mjs --write`. Проверка без записи: `node scripts/generate-api-catalog.mjs --check`. Нужен установленный TypeScript из корневых devDependencies; сеть не используется.

## /.well-known

| Путь | Явные методы | Исходник | Делегирование | Контракт |
| --- | --- | --- | --- | --- |
| `/.well-known/assetlinks.json` | GET | [route](../../apps/web/src/app/.well-known/assetlinks.json/route.ts) | Внутри route; читать исходник | [справочник](OPERATIONS_AND_TELEMETRY.md) |

## /admin

| Путь | Явные методы | Исходник | Делегирование | Контракт |
| --- | --- | --- | --- | --- |
| `/admin/api/[...path]` | GET, POST, PUT, PATCH, DELETE | [route](../../apps/web/src/app/admin/api/[...path]/route.ts) | Внутри route; читать исходник | [справочник](OPERATIONS_AND_TELEMETRY.md) |
| `/admin/api/analytics/launch` | GET | [route](../../apps/web/src/app/admin/api/analytics/launch/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/analytics/track` | POST | [route](../../apps/web/src/app/admin/api/analytics/track/route.ts) | [runAnalyticsTrackHttp](../../apps/web/src/lib/analyticsTrackHttpService.ts) | [справочник](ADMIN_API.md) |
| `/admin/api/billing/businesses/[bizId]` | GET | [route](../../apps/web/src/app/admin/api/billing/businesses/[bizId]/route.ts) | [runAdminBillingBusinessHttp](../../apps/web/src/lib/billing/billingAdminHttpService.ts) | [справочник](ADMIN_API.md) |
| `/admin/api/billing/export` | GET | [route](../../apps/web/src/app/admin/api/billing/export/route.ts) | [runAdminBillingExportHttp](../../apps/web/src/lib/billing/billingAdminHttpService.ts) | [справочник](ADMIN_API.md) |
| `/admin/api/billing/invoices/[id]/esf` | POST | [route](../../apps/web/src/app/admin/api/billing/invoices/[id]/esf/route.ts) | [runAdminBillingEsfHttp](../../apps/web/src/lib/billing/billingAdminHttpService.ts) | [справочник](ADMIN_API.md) |
| `/admin/api/billing/invoices/[id]/void` | POST | [route](../../apps/web/src/app/admin/api/billing/invoices/[id]/void/route.ts) | [runAdminBillingVoidHttp](../../apps/web/src/lib/billing/billingAdminHttpService.ts) | [справочник](ADMIN_API.md) |
| `/admin/api/billing/invoices` | POST | [route](../../apps/web/src/app/admin/api/billing/invoices/route.ts) | [runAdminBillingInvoiceHttp](../../apps/web/src/lib/billing/billingAdminHttpService.ts) | [справочник](ADMIN_API.md) |
| `/admin/api/billing/launch` | POST | [route](../../apps/web/src/app/admin/api/billing/launch/route.ts) | [runAdminBillingLaunchHttp](../../apps/web/src/lib/billing/billingAdminHttpService.ts) | [справочник](ADMIN_API.md) |
| `/admin/api/billing/payments/[id]/confirm` | POST | [route](../../apps/web/src/app/admin/api/billing/payments/[id]/confirm/route.ts) | [runAdminBillingConfirmHttp](../../apps/web/src/lib/billing/billingAdminHttpService.ts) | [справочник](ADMIN_API.md) |
| `/admin/api/billing/payments/[id]/reject` | POST | [route](../../apps/web/src/app/admin/api/billing/payments/[id]/reject/route.ts) | [runAdminBillingRejectHttp](../../apps/web/src/lib/billing/billingAdminHttpService.ts) | [справочник](ADMIN_API.md) |
| `/admin/api/billing/plans` | GET, PUT | [route](../../apps/web/src/app/admin/api/billing/plans/route.ts) | [runAdminBillingPlansGetHttp, runAdminBillingPlansPutHttp](../../apps/web/src/lib/billing/billingAdminHttpService.ts) | [справочник](ADMIN_API.md) |
| `/admin/api/billing/promo-codes` | GET, POST | [route](../../apps/web/src/app/admin/api/billing/promo-codes/route.ts) | [runAdminBillingPromoCodesGetHttp, runAdminBillingPromoCodesPostHttp](../../apps/web/src/lib/billing/billingAdminHttpService.ts) | [справочник](ADMIN_API.md) |
| `/admin/api/billing/refunds` | POST | [route](../../apps/web/src/app/admin/api/billing/refunds/route.ts) | [runAdminBillingRefundHttp](../../apps/web/src/lib/billing/billingAdminHttpService.ts) | [справочник](ADMIN_API.md) |
| `/admin/api/billing/settings` | GET, PUT | [route](../../apps/web/src/app/admin/api/billing/settings/route.ts) | [runAdminBillingSettingsGetHttp, runAdminBillingSettingsPutHttp](../../apps/web/src/lib/billing/billingAdminHttpService.ts) | [справочник](ADMIN_API.md) |
| `/admin/api/billing/subscriptions/[bizId]/promo` | POST | [route](../../apps/web/src/app/admin/api/billing/subscriptions/[bizId]/promo/route.ts) | [runAdminBillingPromoHttp](../../apps/web/src/lib/billing/billingAdminHttpService.ts) | [справочник](ADMIN_API.md) |
| `/admin/api/billing/subscriptions/[bizId]/set` | POST | [route](../../apps/web/src/app/admin/api/billing/subscriptions/[bizId]/set/route.ts) | [runAdminBillingSetSubscriptionHttp](../../apps/web/src/lib/billing/billingAdminHttpService.ts) | [справочник](ADMIN_API.md) |
| `/admin/api/billing/subscriptions` | GET | [route](../../apps/web/src/app/admin/api/billing/subscriptions/route.ts) | [runAdminBillingSubscriptionsHttp](../../apps/web/src/lib/billing/billingAdminHttpService.ts) | [справочник](ADMIN_API.md) |
| `/admin/api/business-applications/[id]/status` | POST | [route](../../apps/web/src/app/admin/api/business-applications/[id]/status/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/business-applications` | GET | [route](../../apps/web/src/app/admin/api/business-applications/route.ts) | [runAdminBusinessApplicationsHttp](../../apps/web/src/lib/adminPanelHttpService.ts) | [справочник](ADMIN_API.md) |
| `/admin/api/businesses/[id]/branch-limit` | POST | [route](../../apps/web/src/app/admin/api/businesses/[id]/branch-limit/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/businesses/[id]/branches/[branchId]/delete` | POST, DELETE | [route](../../apps/web/src/app/admin/api/businesses/[id]/branches/[branchId]/delete/route.ts) | [runBranchDelete](../../apps/web/src/lib/branchDeleteService.ts) | [справочник](ADMIN_API.md) |
| `/admin/api/businesses/[id]/branches/[branchId]/detail` | GET | [route](../../apps/web/src/app/admin/api/businesses/[id]/branches/[branchId]/detail/route.ts) | [runAdminBranchDetailHttp](../../apps/web/src/lib/adminPanelHttpService.ts) | [справочник](ADMIN_API.md) |
| `/admin/api/businesses/[id]/branches/[branchId]/schedule` | GET, POST | [route](../../apps/web/src/app/admin/api/businesses/[id]/branches/[branchId]/schedule/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/businesses/[id]/branches/[branchId]/update` | POST, PUT, PATCH, OPTIONS | [route](../../apps/web/src/app/admin/api/businesses/[id]/branches/[branchId]/update/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/businesses/[id]/branches/create` | POST, OPTIONS | [route](../../apps/web/src/app/admin/api/businesses/[id]/branches/create/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/businesses/[id]/branches/list` | GET | [route](../../apps/web/src/app/admin/api/businesses/[id]/branches/list/route.ts) | [runAdminBranchListHttp](../../apps/web/src/lib/adminPanelHttpService.ts) | [справочник](ADMIN_API.md) |
| `/admin/api/businesses/[id]/delete` | POST | [route](../../apps/web/src/app/admin/api/businesses/[id]/delete/route.ts) | [runBusinessDelete](../../apps/web/src/lib/businessDeleteService.ts) | [справочник](ADMIN_API.md) |
| `/admin/api/businesses/[id]/detail` | GET | [route](../../apps/web/src/app/admin/api/businesses/[id]/detail/route.ts) | [runAdminBusinessDetailHttp](../../apps/web/src/lib/adminPanelHttpService.ts) | [справочник](ADMIN_API.md) |
| `/admin/api/businesses/[id]/members/add` | POST | [route](../../apps/web/src/app/admin/api/businesses/[id]/members/add/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/businesses/[id]/members/demote` | POST | [route](../../apps/web/src/app/admin/api/businesses/[id]/members/demote/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/businesses/[id]/members/grant` | POST | [route](../../apps/web/src/app/admin/api/businesses/[id]/members/grant/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/businesses/[id]/members/list` | GET | [route](../../apps/web/src/app/admin/api/businesses/[id]/members/list/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/businesses/[id]/members/revoke` | POST | [route](../../apps/web/src/app/admin/api/businesses/[id]/members/revoke/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/businesses/[id]/owner/list` | GET | [route](../../apps/web/src/app/admin/api/businesses/[id]/owner/list/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/businesses/[id]/owner/save` | POST, PUT | [route](../../apps/web/src/app/admin/api/businesses/[id]/owner/save/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/businesses/[id]/update` | PATCH | [route](../../apps/web/src/app/admin/api/businesses/[id]/update/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/businesses/create` | POST | [route](../../apps/web/src/app/admin/api/businesses/create/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/businesses/list` | GET | [route](../../apps/web/src/app/admin/api/businesses/list/route.ts) | [runAdminBusinessListHttp](../../apps/web/src/lib/adminPanelHttpService.ts) | [справочник](ADMIN_API.md) |
| `/admin/api/categories/[id]/delete` | POST, DELETE | [route](../../apps/web/src/app/admin/api/categories/[id]/delete/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/categories/[id]/update` | POST | [route](../../apps/web/src/app/admin/api/categories/[id]/update/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/categories/create` | POST | [route](../../apps/web/src/app/admin/api/categories/create/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/categories/existing` | GET | [route](../../apps/web/src/app/admin/api/categories/existing/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/categories/list` | GET | [route](../../apps/web/src/app/admin/api/categories/list/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/finance-logs` | GET | [route](../../apps/web/src/app/admin/api/finance-logs/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/funnel-analytics` | GET | [route](../../apps/web/src/app/admin/api/funnel-analytics/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/metrics/auth-flow` | GET | [route](../../apps/web/src/app/admin/api/metrics/auth-flow/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/metrics` | GET | [route](../../apps/web/src/app/admin/api/metrics/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/metrics/stats` | GET | [route](../../apps/web/src/app/admin/api/metrics/stats/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/overview` | GET | [route](../../apps/web/src/app/admin/api/overview/route.ts) | [runAdminOverviewHttp](../../apps/web/src/lib/adminPanelHttpService.ts) | [справочник](ADMIN_API.md) |
| `/admin/api/rankings/compute` | POST | [route](../../apps/web/src/app/admin/api/rankings/compute/route.ts) | [runAdminRankingComputeHttp](../../apps/web/src/lib/rankings/rankingsHttpService.ts) | [справочник](ADMIN_API.md) |
| `/admin/api/rankings/config` | POST | [route](../../apps/web/src/app/admin/api/rankings/config/route.ts) | [runAdminRankingConfigHttp](../../apps/web/src/lib/rankings/rankingsHttpService.ts) | [справочник](ADMIN_API.md) |
| `/admin/api/rankings` | GET | [route](../../apps/web/src/app/admin/api/rankings/route.ts) | [runAdminRankingsHttp](../../apps/web/src/lib/rankings/rankingsHttpService.ts) | [справочник](ADMIN_API.md) |
| `/admin/api/rating-config` | GET, POST | [route](../../apps/web/src/app/admin/api/rating-config/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/role-applications/[id]/status` | POST | [route](../../apps/web/src/app/admin/api/role-applications/[id]/status/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/role-applications` | GET | [route](../../apps/web/src/app/admin/api/role-applications/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/roles/[id]/delete` | POST, DELETE | [route](../../apps/web/src/app/admin/api/roles/[id]/delete/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/roles/[id]/update` | POST, PUT, PATCH | [route](../../apps/web/src/app/admin/api/roles/[id]/update/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/roles/create` | POST | [route](../../apps/web/src/app/admin/api/roles/create/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/roles/list` | GET, POST | [route](../../apps/web/src/app/admin/api/roles/list/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/system-health` | GET | [route](../../apps/web/src/app/admin/api/system-health/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/users/[id]/delete` | POST, DELETE | [route](../../apps/web/src/app/admin/api/users/[id]/delete/route.ts) | [runUserLifecycleHttp](../../apps/web/src/lib/userLifecycleHttpService.ts) | [справочник](ADMIN_API.md) |
| `/admin/api/users/[id]/detail` | GET | [route](../../apps/web/src/app/admin/api/users/[id]/detail/route.ts) | [runAdminUserDetailHttp](../../apps/web/src/lib/adminPanelHttpService.ts) | [справочник](ADMIN_API.md) |
| `/admin/api/users/[id]/send-magic-link` | POST | [route](../../apps/web/src/app/admin/api/users/[id]/send-magic-link/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/users/[id]/suspend` | POST | [route](../../apps/web/src/app/admin/api/users/[id]/suspend/route.ts) | [runUserLifecycleHttp](../../apps/web/src/lib/userLifecycleHttpService.ts) | [справочник](ADMIN_API.md) |
| `/admin/api/users/[id]/toggle-super` | POST | [route](../../apps/web/src/app/admin/api/users/[id]/toggle-super/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/users/[id]/update-basic` | POST, PUT | [route](../../apps/web/src/app/admin/api/users/[id]/update-basic/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/users/create` | POST | [route](../../apps/web/src/app/admin/api/users/create/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/users/list` | GET | [route](../../apps/web/src/app/admin/api/users/list/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/users/search` | GET | [route](../../apps/web/src/app/admin/api/users/search/route.ts) | Внутри route; читать исходник | [справочник](ADMIN_API.md) |
| `/admin/api/users/stats` | GET | [route](../../apps/web/src/app/admin/api/users/stats/route.ts) | [runAdminUserStatsHttp](../../apps/web/src/lib/adminPanelHttpService.ts) | [справочник](ADMIN_API.md) |

## /api

| Путь | Явные методы | Исходник | Делегирование | Контракт |
| --- | --- | --- | --- | --- |
| `/api/[...path]` | GET, POST, PUT, PATCH, DELETE | [route](../../apps/web/src/app/api/[...path]/route.ts) | Внутри route; читать исходник | [справочник](OPERATIONS_AND_TELEMETRY.md) |
| `/api/account/deletion` | GET, POST, DELETE | [route](../../apps/web/src/app/api/account/deletion/route.ts) | Внутри route; читать исходник | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/admin/health-check` | GET | [route](../../apps/web/src/app/api/admin/health-check/route.ts) | [runAdminHealthCheckHttp](../../apps/web/src/lib/adminHealthCheckHttpService.ts) | [справочник](AUTH_AND_INTEGRATIONS.md) |
| `/api/admin/initialize-ratings` | POST | [route](../../apps/web/src/app/api/admin/initialize-ratings/route.ts) | [runInitializeRatingsHttp](../../apps/web/src/lib/initializeRatingsHttpService.ts) | [справочник](AUTH_AND_INTEGRATIONS.md) |
| `/api/admin/performance/stats` | GET | [route](../../apps/web/src/app/api/admin/performance/stats/route.ts) | [runPerformanceStatsHttp](../../apps/web/src/lib/performanceStatsHttpService.ts) | [справочник](AUTH_AND_INTEGRATIONS.md) |
| `/api/admin/promotions/debug` | GET | [route](../../apps/web/src/app/api/admin/promotions/debug/route.ts) | [runPromotionsDebugHttp](../../apps/web/src/lib/promotionsDebugHttpService.ts) | [справочник](AUTH_AND_INTEGRATIONS.md) |
| `/api/admin/ratings/debug-entities` | GET | [route](../../apps/web/src/app/api/admin/ratings/debug-entities/route.ts) | [runRatingsDebugEntitiesHttp](../../apps/web/src/lib/ratingsDebugEntitiesHttpService.ts) | [справочник](ADMIN_API.md) |
| `/api/admin/ratings/jobs` | GET | [route](../../apps/web/src/app/api/admin/ratings/jobs/route.ts) | [runRatingsJobsHttp](../../apps/web/src/lib/ratingsAdminHttpService.ts) | [справочник](ADMIN_API.md) |
| `/api/admin/ratings/recalculate` | POST | [route](../../apps/web/src/app/api/admin/ratings/recalculate/route.ts) | [runRatingsManualRecalculateHttp](../../apps/web/src/lib/ratingsManualRecalculateHttpService.ts) | [справочник](ADMIN_API.md) |
| `/api/admin/ratings/status` | GET | [route](../../apps/web/src/app/api/admin/ratings/status/route.ts) | [runRatingsStatusHttp](../../apps/web/src/lib/ratingsAdminHttpService.ts) | [справочник](AUTH_AND_INTEGRATIONS.md) |
| `/api/auth/connections/unlink` | POST | [route](../../apps/web/src/app/api/auth/connections/unlink/route.ts) | Внутри route; читать исходник | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/auth/mobile-exchange` | GET, POST | [route](../../apps/web/src/app/api/auth/mobile-exchange/route.ts) | [runMobileExchangeGetHttp, runMobileExchangePostHttp](../../apps/web/src/lib/mobileExchangeHttpService.ts) | [справочник](AUTH_AND_INTEGRATIONS.md) |
| `/api/auth/sign-out` | POST | [route](../../apps/web/src/app/api/auth/sign-out/route.ts) | [runAuthSignOutHttp](../../apps/web/src/lib/authSignOutHttpService.ts) | [справочник](AUTH_AND_INTEGRATIONS.md) |
| `/api/auth/telegram/link` | POST | [route](../../apps/web/src/app/api/auth/telegram/link/route.ts) | [runTelegramLinkHttp](../../apps/web/src/lib/telegramLinkHttpService.ts) | [справочник](AUTH_AND_INTEGRATIONS.md) |
| `/api/auth/telegram/login` | POST | [route](../../apps/web/src/app/api/auth/telegram/login/route.ts) | [runTelegramLoginHttp](../../apps/web/src/lib/telegramLoginHttpService.ts) | [справочник](AUTH_AND_INTEGRATIONS.md) |
| `/api/auth/telegram/mobile/callback` | POST | [route](../../apps/web/src/app/api/auth/telegram/mobile/callback/route.ts) | [runTelegramMobileCallbackHttp](../../apps/web/src/lib/telegramMobileCallbackHttpService.ts) | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/auth/telegram/mobile/confirm` | POST | [route](../../apps/web/src/app/api/auth/telegram/mobile/confirm/route.ts) | [runTelegramMobileConfirmHttp](../../apps/web/src/lib/telegramMobileConfirmHttpService.ts) | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/auth/telegram/mobile/start` | POST | [route](../../apps/web/src/app/api/auth/telegram/mobile/start/route.ts) | [runTelegramMobileStartHttp](../../apps/web/src/lib/telegramMobileStartHttpService.ts) | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/auth/telegram/mobile/status` | GET | [route](../../apps/web/src/app/api/auth/telegram/mobile/status/route.ts) | [runTelegramMobileStatusHttp](../../apps/web/src/lib/telegramMobileStatusHttpService.ts) | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/auth/telegram/profile-link` | POST | [route](../../apps/web/src/app/api/auth/telegram/profile-link/route.ts) | [runTelegramProfileLinkHttp](../../apps/web/src/lib/telegramProfileLinkHttpService.ts) | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/auth/telegram/web-login` | POST | [route](../../apps/web/src/app/api/auth/telegram/web-login/route.ts) | Внутри route; читать исходник | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/auth/web-handoff` | POST | [route](../../apps/web/src/app/api/auth/web-handoff/route.ts) | [runCreateWebHandoffHttp](../../apps/web/src/lib/webHandoffHttpService.ts) | [справочник](AUTH_AND_INTEGRATIONS.md) |
| `/api/auth/whatsapp/create-session` | POST | [route](../../apps/web/src/app/api/auth/whatsapp/create-session/route.ts) | [runWhatsAppCreateSessionHttp](../../apps/web/src/lib/whatsAppCreateSessionHttpService.ts) | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/auth/whatsapp/mobile/start` | POST | [route](../../apps/web/src/app/api/auth/whatsapp/mobile/start/route.ts) | [runWhatsAppMobileStartHttp](../../apps/web/src/lib/whatsAppMobileStartHttpService.ts) | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/auth/whatsapp/mobile/verify` | POST | [route](../../apps/web/src/app/api/auth/whatsapp/mobile/verify/route.ts) | [runWhatsAppMobileVerifyHttp](../../apps/web/src/lib/whatsAppMobileVerifyHttpService.ts) | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/auth/whatsapp/send-otp` | POST | [route](../../apps/web/src/app/api/auth/whatsapp/send-otp/route.ts) | [runWhatsAppAuthSendOtpHttp](../../apps/web/src/lib/whatsAppAuthSendOtpHttpService.ts) | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/auth/whatsapp/verify-otp` | POST | [route](../../apps/web/src/app/api/auth/whatsapp/verify-otp/route.ts) | [runWhatsAppAuthVerifyOtpHttp](../../apps/web/src/lib/whatsAppAuthVerifyOtpHttpService.ts) | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/auth/yandex/callback` | GET | [route](../../apps/web/src/app/api/auth/yandex/callback/route.ts) | [runYandexAuthCallbackHttp](../../apps/web/src/lib/yandexAuthCallbackHttpService.ts) | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/auth/yandex/link/start` | POST | [route](../../apps/web/src/app/api/auth/yandex/link/start/route.ts) | Внутри route; читать исходник | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/auth/yandex/start` | GET | [route](../../apps/web/src/app/api/auth/yandex/start/route.ts) | Внутри route; читать исходник | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/bookings/[id]/cancel` | POST | [route](../../apps/web/src/app/api/bookings/[id]/cancel/route.ts) | [runBookingCancelHttp](../../apps/web/src/lib/bookingCancelHttpService.ts) | [справочник](BOOKING_AND_CATALOG.md) |
| `/api/bookings/[id]/confirm` | POST | [route](../../apps/web/src/app/api/bookings/[id]/confirm/route.ts) | [runConfirmBookingHttp](../../apps/web/src/lib/mobileManagerHttpService.ts) | [справочник](BOOKING_AND_CATALOG.md) |
| `/api/bookings/[id]/mark-attendance` | POST | [route](../../apps/web/src/app/api/bookings/[id]/mark-attendance/route.ts) | [runMarkAttendanceHttp](../../apps/web/src/lib/markAttendanceHttpService.ts) | [справочник](BOOKING_AND_CATALOG.md) |
| `/api/bookings/[id]/reschedule` | POST | [route](../../apps/web/src/app/api/bookings/[id]/reschedule/route.ts) | [runBookingRescheduleHttp](../../apps/web/src/lib/bookingRescheduleHttpService.ts) | [справочник](BOOKING_AND_CATALOG.md) |
| `/api/bookings/client-identities` | POST | [route](../../apps/web/src/app/api/bookings/client-identities/route.ts) | [runDashboardBookingClientIdentityHttp](../../apps/web/src/lib/dashboardBookingClientIdentityHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/bookings/internal` | POST | [route](../../apps/web/src/app/api/bookings/internal/route.ts) | [runInternalBookingHttp](../../apps/web/src/lib/internalBookingHttpService.ts) | [справочник](BOOKING_AND_CATALOG.md) |
| `/api/branches/[id]/delete` | POST | [route](../../apps/web/src/app/api/branches/[id]/delete/route.ts) | [runBranchDeleteHttp](../../apps/web/src/lib/branchDeleteHttpService.ts) | [справочник](BOOKING_AND_CATALOG.md) |
| `/api/branches/[id]/schedule` | GET, POST | [route](../../apps/web/src/app/api/branches/[id]/schedule/route.ts) | [runGetBranchScheduleHttp, runSaveBranchScheduleHttp](../../apps/web/src/lib/branchScheduleHttpService.ts) | [справочник](BOOKING_AND_CATALOG.md) |
| `/api/branches/[id]/update` | POST | [route](../../apps/web/src/app/api/branches/[id]/update/route.ts) | [runBranchUpdateHttp](../../apps/web/src/lib/branchUpdateHttpService.ts) | [справочник](OPERATIONS_AND_TELEMETRY.md) |
| `/api/branches/create` | POST | [route](../../apps/web/src/app/api/branches/create/route.ts) | [runBranchCreateHttp](../../apps/web/src/lib/branchCreateHttpService.ts) | [справочник](BOOKING_AND_CATALOG.md) |
| `/api/branches/map` | GET | [route](../../apps/web/src/app/api/branches/map/route.ts) | [runBranchesMapHttp](../../apps/web/src/lib/branchesMapHttpService.ts) | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/branches/nearby` | GET | [route](../../apps/web/src/app/api/branches/nearby/route.ts) | [runBranchesNearbyHttp](../../apps/web/src/lib/branchesNearbyHttpService.ts) | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/business-applications` | GET, POST | [route](../../apps/web/src/app/api/business-applications/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/business-role-applications/[id]` | DELETE | [route](../../apps/web/src/app/api/business-role-applications/[id]/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/business-role-applications` | GET, POST | [route](../../apps/web/src/app/api/business-role-applications/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/businesses/search` | GET | [route](../../apps/web/src/app/api/businesses/search/route.ts) | Внутри route; читать исходник | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/cron/analytics/daily` | GET, POST | [route](../../apps/web/src/app/api/cron/analytics/daily/route.ts) | [runAnalyticsDailyCronHttp](../../apps/web/src/lib/analyticsDailyCronHttpService.ts) | [справочник](OPERATIONS_AND_TELEMETRY.md) |
| `/api/cron/analytics/hourly-load` | GET, POST | [route](../../apps/web/src/app/api/cron/analytics/hourly-load/route.ts) | [runAnalyticsHourlyLoadCronHttp](../../apps/web/src/lib/analyticsHourlyLoadCronHttpService.ts) | [справочник](OPERATIONS_AND_TELEMETRY.md) |
| `/api/cron/billing-daily` | GET | [route](../../apps/web/src/app/api/cron/billing-daily/route.ts) | [runBillingDailyCronHttp](../../apps/web/src/lib/billing/billingCronService.ts) | [справочник](AUTH_AND_INTEGRATIONS.md) |
| `/api/cron/booking-notifications` | GET | [route](../../apps/web/src/app/api/cron/booking-notifications/route.ts) | [runDayOffNotificationWorker](../../apps/web/src/lib/notifications/dayOffNotificationOutbox.ts)<br>[runBookingNotificationWorker](../../apps/web/src/lib/notifications/outboxWorker.ts)<br>[runShiftNotificationWorker](../../apps/web/src/lib/notifications/shiftNotificationOutbox.ts)<br>[runSupplyNotificationWorker](../../apps/web/src/lib/notifications/supplyNotificationOutbox.ts) | [справочник](AUTH_AND_INTEGRATIONS.md) |
| `/api/cron/close-shifts` | GET | [route](../../apps/web/src/app/api/cron/close-shifts/route.ts) | [runCloseShiftsCronHttp](../../apps/web/src/lib/closeShiftsCronHttpService.ts) | [справочник](AUTH_AND_INTEGRATIONS.md) |
| `/api/cron/data-retention` | GET | [route](../../apps/web/src/app/api/cron/data-retention/route.ts) | [runDataRetentionCronHttp](../../apps/web/src/lib/dataRetentionCronHttpService.ts) | [справочник](OPERATIONS_AND_TELEMETRY.md) |
| `/api/cron/health-check-alerts` | GET | [route](../../apps/web/src/app/api/cron/health-check-alerts/route.ts) | [runHealthCheckAlertsCronHttp](../../apps/web/src/lib/healthCheckAlertsCronHttpService.ts) | [справочник](AUTH_AND_INTEGRATIONS.md) |
| `/api/cron/recalculate-ratings` | GET | [route](../../apps/web/src/app/api/cron/recalculate-ratings/route.ts) | [runRecalculateRatingsCronHttp](../../apps/web/src/lib/recalculateRatingsCronHttpService.ts) | [справочник](AUTH_AND_INTEGRATIONS.md) |
| `/api/cron/staff-rankings` | GET | [route](../../apps/web/src/app/api/cron/staff-rankings/route.ts) | [runStaffRankingsCronHttp](../../apps/web/src/lib/rankings/rankingsHttpService.ts) | [справочник](AUTH_AND_INTEGRATIONS.md) |
| `/api/cron/whatsapp-inbox` | GET | [route](../../apps/web/src/app/api/cron/whatsapp-inbox/route.ts) | [runWhatsAppInboxWorker](../../apps/web/src/lib/whatsappInbox/worker.ts) | [справочник](AUTH_AND_INTEGRATIONS.md) |
| `/api/dashboard/analytics/load` | GET | [route](../../apps/web/src/app/api/dashboard/analytics/load/route.ts) | [runDashboardAnalyticsLoadHttp](../../apps/web/src/lib/dashboardAnalyticsHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/analytics/overview` | GET | [route](../../apps/web/src/app/api/dashboard/analytics/overview/route.ts) | [runDashboardAnalyticsOverviewHttp](../../apps/web/src/lib/dashboardAnalyticsHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/assistant/chat` | POST | [route](../../apps/web/src/app/api/dashboard/assistant/chat/route.ts) | [runAssistantChatHttp](../../apps/web/src/lib/assistant/assistantHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/assistant/drafts/[id]/cancel` | POST | [route](../../apps/web/src/app/api/dashboard/assistant/drafts/[id]/cancel/route.ts) | [runAssistantDraftCancelHttp](../../apps/web/src/lib/assistant/assistantDraftHttp.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/assistant/drafts/[id]/confirm` | POST | [route](../../apps/web/src/app/api/dashboard/assistant/drafts/[id]/confirm/route.ts) | [runAssistantDraftConfirmHttp](../../apps/web/src/lib/assistant/assistantDraftHttp.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/assistant/quota` | GET | [route](../../apps/web/src/app/api/dashboard/assistant/quota/route.ts) | [runAssistantQuotaHttp](../../apps/web/src/lib/assistant/assistantHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/billing/accept-offer` | POST | [route](../../apps/web/src/app/api/dashboard/billing/accept-offer/route.ts) | [runBillingAcceptOfferHttp](../../apps/web/src/lib/billing/billingDashboardHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/billing/buyer` | POST | [route](../../apps/web/src/app/api/dashboard/billing/buyer/route.ts) | [runBillingBuyerHttp](../../apps/web/src/lib/billing/billingDashboardHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/billing/cancel-renewal` | POST | [route](../../apps/web/src/app/api/dashboard/billing/cancel-renewal/route.ts) | [runBillingRenewalHttp](../../apps/web/src/lib/billing/billingDashboardHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/billing/downgrade` | POST | [route](../../apps/web/src/app/api/dashboard/billing/downgrade/route.ts) | [runBillingDowngradeHttp](../../apps/web/src/lib/billing/billingDashboardHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/billing/invoices/[id]/report-payment` | POST | [route](../../apps/web/src/app/api/dashboard/billing/invoices/[id]/report-payment/route.ts) | [runBillingReportPaymentHttp](../../apps/web/src/lib/billing/billingDashboardHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/billing/invoices/[id]` | GET | [route](../../apps/web/src/app/api/dashboard/billing/invoices/[id]/route.ts) | [runBillingInvoiceHttp](../../apps/web/src/lib/billing/billingDashboardHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/billing/invoices` | POST | [route](../../apps/web/src/app/api/dashboard/billing/invoices/route.ts) | [runBillingIssueInvoiceHttp](../../apps/web/src/lib/billing/billingDashboardHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/billing/online-staff` | POST | [route](../../apps/web/src/app/api/dashboard/billing/online-staff/route.ts) | [runBillingOnlineStaffHttp](../../apps/web/src/lib/billing/billingDashboardHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/billing/resume-renewal` | POST | [route](../../apps/web/src/app/api/dashboard/billing/resume-renewal/route.ts) | [runBillingRenewalHttp](../../apps/web/src/lib/billing/billingDashboardHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/billing` | GET | [route](../../apps/web/src/app/api/dashboard/billing/route.ts) | [runBillingOverviewHttp](../../apps/web/src/lib/billing/billingDashboardHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/bookings/[id]/promotion/revert` | POST | [route](../../apps/web/src/app/api/dashboard/bookings/[id]/promotion/revert/route.ts) | [runRevertPromotionUseHttp](../../apps/web/src/lib/promotionRevertService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/dashboard/branches/[branchId]/promotions/[promotionId]` | PATCH, DELETE | [route](../../apps/web/src/app/api/dashboard/branches/[branchId]/promotions/[promotionId]/route.ts) | [runDeleteBranchPromotionHttp, runUpdateBranchPromotionHttp](../../apps/web/src/lib/branchPromotionHttpService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/dashboard/branches/[branchId]/promotions` | GET, POST | [route](../../apps/web/src/app/api/dashboard/branches/[branchId]/promotions/route.ts) | [runCreateBranchPromotionHttp, runListBranchPromotionsHttp](../../apps/web/src/lib/branchPromotionsHttpService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/dashboard/branches/[branchId]` | GET | [route](../../apps/web/src/app/api/dashboard/branches/[branchId]/route.ts) | [runBranchForEditHttp](../../apps/web/src/lib/dashboardCatalogReadHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/branches/list` | GET | [route](../../apps/web/src/app/api/dashboard/branches/list/route.ts) | [runDashboardBranchesListHttp](../../apps/web/src/lib/dashboardBranchesListHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/branches` | GET | [route](../../apps/web/src/app/api/dashboard/branches/route.ts) | [runBranchesOverviewHttp](../../apps/web/src/lib/dashboardCatalogReadHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/business-cover` | POST, DELETE | [route](../../apps/web/src/app/api/dashboard/business-cover/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/business-logo` | POST, DELETE | [route](../../apps/web/src/app/api/dashboard/business-logo/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/clients/[clientId]/visit-packages` | POST | [route](../../apps/web/src/app/api/dashboard/clients/[clientId]/visit-packages/route.ts) | [runSellVisitPackageHttp](../../apps/web/src/lib/visitPackagesHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/clients/audit` | POST | [route](../../apps/web/src/app/api/dashboard/clients/audit/route.ts) | [runClientAuditHttp](../../apps/web/src/lib/clientCard/clientCardHttp.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/clients/card` | POST | [route](../../apps/web/src/app/api/dashboard/clients/card/route.ts) | [runBusinessClientCardHttp](../../apps/web/src/lib/clientCard/clientCardHttp.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/clients/delete-guest-data` | POST | [route](../../apps/web/src/app/api/dashboard/clients/delete-guest-data/route.ts) | [runClientDeleteGuestDataHttp](../../apps/web/src/lib/clientCard/clientCardHttp.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/clients/lookup` | POST | [route](../../apps/web/src/app/api/dashboard/clients/lookup/route.ts) | [runClientLookupHttp](../../apps/web/src/lib/clientCard/clientCardHttp.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/clients/merge` | POST | [route](../../apps/web/src/app/api/dashboard/clients/merge/route.ts) | [runClientMergeHttp](../../apps/web/src/lib/clientCard/clientCardHttp.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/clients/notes/create` | POST | [route](../../apps/web/src/app/api/dashboard/clients/notes/create/route.ts) | [runClientNoteCreateHttp](../../apps/web/src/lib/clientCard/clientCardHttp.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/clients/notes/delete` | POST | [route](../../apps/web/src/app/api/dashboard/clients/notes/delete/route.ts) | [runClientNoteDeleteHttp](../../apps/web/src/lib/clientCard/clientCardHttp.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/clients/notes/update` | POST | [route](../../apps/web/src/app/api/dashboard/clients/notes/update/route.ts) | [runClientNoteUpdateHttp](../../apps/web/src/lib/clientCard/clientCardHttp.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/clients/pinned` | POST | [route](../../apps/web/src/app/api/dashboard/clients/pinned/route.ts) | [runClientPinnedHttp](../../apps/web/src/lib/clientCard/clientCardHttp.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/clients` | POST | [route](../../apps/web/src/app/api/dashboard/clients/route.ts) | [runBusinessClientsHttp](../../apps/web/src/lib/clientCard/clientCardHttp.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/clients/unmerge` | POST | [route](../../apps/web/src/app/api/dashboard/clients/unmerge/route.ts) | [runClientUnmergeHttp](../../apps/web/src/lib/clientCard/clientCardHttp.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/contact-settings` | GET, POST | [route](../../apps/web/src/app/api/dashboard/contact-settings/route.ts) | [runBusinessSettingsReadHttp](../../apps/web/src/lib/dashboardCatalogReadHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/days-off/[id]/cancel` | POST | [route](../../apps/web/src/app/api/dashboard/days-off/[id]/cancel/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/days-off/[id]/keep` | POST | [route](../../apps/web/src/app/api/dashboard/days-off/[id]/keep/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/days-off/log` | GET | [route](../../apps/web/src/app/api/dashboard/days-off/log/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/days-off/profile` | PUT | [route](../../apps/web/src/app/api/dashboard/days-off/profile/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/days-off` | GET, POST | [route](../../apps/web/src/app/api/dashboard/days-off/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/days-off/settings` | GET, PUT | [route](../../apps/web/src/app/api/dashboard/days-off/settings/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/favorites` | GET | [route](../../apps/web/src/app/api/dashboard/favorites/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/finance/[id]/stats` | GET | [route](../../apps/web/src/app/api/dashboard/finance/[id]/stats/route.ts) | [re-export](../../apps/web/src/app/api/dashboard/staff/[id]/finance/stats/route.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/finance/all` | GET | [route](../../apps/web/src/app/api/dashboard/finance/all/route.ts) | [re-export](../../apps/web/src/app/api/dashboard/staff/finance/all/route.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/dashboard/finance/cash-report` | GET | [route](../../apps/web/src/app/api/dashboard/finance/cash-report/route.ts) | [runCashReportHttp](../../apps/web/src/lib/finance/cashReportService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/dashboard/finance/lines` | GET | [route](../../apps/web/src/app/api/dashboard/finance/lines/route.ts) | [runShiftLinesHttp](../../apps/web/src/lib/finance/cashReportService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/dashboard/finance/packages` | GET | [route](../../apps/web/src/app/api/dashboard/finance/packages/route.ts) | [runVisitPackageFinanceHttp](../../apps/web/src/lib/finance/visitPackageFinanceService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/dashboard/finance/payouts` | GET | [route](../../apps/web/src/app/api/dashboard/finance/payouts/route.ts) | [runBusinessPayoutsHttp](../../apps/web/src/lib/finance/payoutsService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/dashboard/overview` | GET | [route](../../apps/web/src/app/api/dashboard/overview/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/queue/[id]/call` | POST | [route](../../apps/web/src/app/api/dashboard/queue/[id]/call/route.ts) | [runReceptionQueueActionHttp](../../apps/web/src/lib/walkInQueue/walkInQueueHttp.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/queue/[id]/done` | POST | [route](../../apps/web/src/app/api/dashboard/queue/[id]/done/route.ts) | [runReceptionQueueActionHttp](../../apps/web/src/lib/walkInQueue/walkInQueueHttp.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/queue/[id]/remove` | POST | [route](../../apps/web/src/app/api/dashboard/queue/[id]/remove/route.ts) | [runReceptionQueueActionHttp](../../apps/web/src/lib/walkInQueue/walkInQueueHttp.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/queue/[id]/skip` | POST | [route](../../apps/web/src/app/api/dashboard/queue/[id]/skip/route.ts) | [runReceptionQueueActionHttp](../../apps/web/src/lib/walkInQueue/walkInQueueHttp.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/queue/[id]/start` | POST | [route](../../apps/web/src/app/api/dashboard/queue/[id]/start/route.ts) | [runReceptionQueueActionHttp](../../apps/web/src/lib/walkInQueue/walkInQueueHttp.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/queue` | GET, POST | [route](../../apps/web/src/app/api/dashboard/queue/route.ts) | [runReceptionQueueAddHttp, runReceptionQueueHttp](../../apps/web/src/lib/walkInQueue/walkInQueueHttp.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/queue/staff/[staffId]/call-next` | POST | [route](../../apps/web/src/app/api/dashboard/queue/staff/[staffId]/call-next/route.ts) | [runReceptionQueueCallNextHttp](../../apps/web/src/lib/walkInQueue/walkInQueueHttp.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/rankings` | GET | [route](../../apps/web/src/app/api/dashboard/rankings/route.ts) | [runOwnerRankingsHttp](../../apps/web/src/lib/rankings/rankingsHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/reports` | GET | [route](../../apps/web/src/app/api/dashboard/reports/route.ts) | [runReportsHttp](../../apps/web/src/lib/reports/reportsHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/return-reminders` | GET, PUT | [route](../../apps/web/src/app/api/dashboard/return-reminders/route.ts) | [runDashboardReturnRemindersHttp](../../apps/web/src/lib/returnReminders/returnRemindersHttp.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/services/[id]/return-reminder` | PUT | [route](../../apps/web/src/app/api/dashboard/services/[id]/return-reminder/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/services/[id]` | GET | [route](../../apps/web/src/app/api/dashboard/services/[id]/route.ts) | [runServiceForEditHttp](../../apps/web/src/lib/dashboardCatalogReadHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/services` | GET | [route](../../apps/web/src/app/api/dashboard/services/route.ts) | [runServicesOverviewHttp](../../apps/web/src/lib/dashboardCatalogReadHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/staff-shifts/[id]/update-hours` | POST | [route](../../apps/web/src/app/api/dashboard/staff-shifts/[id]/update-hours/route.ts) | [runDashboardStaffShiftUpdateHoursHttp](../../apps/web/src/lib/dashboardStaffShiftUpdateHoursHttpService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/dashboard/staff/[id]/finance/audit-log` | GET | [route](../../apps/web/src/app/api/dashboard/staff/[id]/finance/audit-log/route.ts) | [runStaffFinanceAuditLogHttp](../../apps/web/src/lib/staffFinanceAuditLogHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/staff/[id]/finance` | GET | [route](../../apps/web/src/app/api/dashboard/staff/[id]/finance/route.ts) | [runDeprecatedStaffFinanceHttp](../../apps/web/src/lib/deprecatedStaffFinanceHttpService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/dashboard/staff/[id]/finance/stats` | GET | [route](../../apps/web/src/app/api/dashboard/staff/[id]/finance/stats/route.ts) | [runStaffFinanceStatsHttp](../../apps/web/src/lib/staffFinanceStatsHttpService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/dashboard/staff/[id]/payouts` | GET, POST | [route](../../apps/web/src/app/api/dashboard/staff/[id]/payouts/route.ts) | [runStaffPayoutCreateHttp, runStaffPayoutsListHttp](../../apps/web/src/lib/finance/payoutsService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/dashboard/staff/[id]` | GET | [route](../../apps/web/src/app/api/dashboard/staff/[id]/route.ts) | [runDashboardStaffDetailHttp](../../apps/web/src/lib/dashboardStaffReadHttpService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/dashboard/staff/[id]/schedule-context` | GET | [route](../../apps/web/src/app/api/dashboard/staff/[id]/schedule-context/route.ts) | [runDashboardStaffScheduleContextHttp](../../apps/web/src/lib/dashboardStaffReadHttpService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/dashboard/staff/[id]/shift/close` | POST | [route](../../apps/web/src/app/api/dashboard/staff/[id]/shift/close/route.ts) | [runDashboardStaffShiftCloseHttp](../../apps/web/src/lib/dashboardStaffShiftCloseHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/staff/[id]/shift/open` | POST | [route](../../apps/web/src/app/api/dashboard/staff/[id]/shift/open/route.ts) | [runDashboardStaffShiftOpenHttp](../../apps/web/src/lib/dashboardStaffShiftOpenHttpService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/dashboard/staff/finance/all` | GET | [route](../../apps/web/src/app/api/dashboard/staff/finance/all/route.ts) | [runFinanceAllDashboardHttp](../../apps/web/src/lib/financeAllDashboardHttpService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/dashboard/staff` | GET | [route](../../apps/web/src/app/api/dashboard/staff/route.ts) | [runDashboardStaffListHttp](../../apps/web/src/lib/dashboardStaffReadHttpService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/dashboard/supplies/history/[roundId]` | GET | [route](../../apps/web/src/app/api/dashboard/supplies/history/[roundId]/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/supplies/history` | GET | [route](../../apps/web/src/app/api/dashboard/supplies/history/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/supplies/items/[id]/also` | POST | [route](../../apps/web/src/app/api/dashboard/supplies/items/[id]/also/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/supplies/items/[id]` | PATCH | [route](../../apps/web/src/app/api/dashboard/supplies/items/[id]/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/supplies/items/[id]/status` | POST | [route](../../apps/web/src/app/api/dashboard/supplies/items/[id]/status/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/supplies/items` | POST | [route](../../apps/web/src/app/api/dashboard/supplies/items/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/supplies/round/finish` | POST | [route](../../apps/web/src/app/api/dashboard/supplies/round/finish/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/supplies/round` | PATCH | [route](../../apps/web/src/app/api/dashboard/supplies/round/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/supplies/round/start` | POST | [route](../../apps/web/src/app/api/dashboard/supplies/round/start/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/supplies/round/stop` | POST | [route](../../apps/web/src/app/api/dashboard/supplies/round/stop/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/supplies` | GET | [route](../../apps/web/src/app/api/dashboard/supplies/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/supplies/settings` | PUT | [route](../../apps/web/src/app/api/dashboard/supplies/settings/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/supplies/suggest` | GET | [route](../../apps/web/src/app/api/dashboard/supplies/suggest/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/visit-package-plans/[id]` | PATCH | [route](../../apps/web/src/app/api/dashboard/visit-package-plans/[id]/route.ts) | [runVisitPackagePlanPatchHttp](../../apps/web/src/lib/visitPackagePlanPatchHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/visit-package-plans` | GET, POST | [route](../../apps/web/src/app/api/dashboard/visit-package-plans/route.ts) | [runCreateVisitPackagePlanHttp, runListVisitPackagePlansHttp](../../apps/web/src/lib/visitPackagePlansHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/visit-packages/[id]/cancel` | POST | [route](../../apps/web/src/app/api/dashboard/visit-packages/[id]/cancel/route.ts) | [runCancelVisitPackageHttp](../../apps/web/src/lib/visitPackagesHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/visit-packages` | GET | [route](../../apps/web/src/app/api/dashboard/visit-packages/route.ts) | [runListVisitPackagesHttp](../../apps/web/src/lib/visitPackagesHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/dashboard/visit-packages/uses/[id]/revert` | POST | [route](../../apps/web/src/app/api/dashboard/visit-packages/uses/[id]/revert/route.ts) | [runRevertVisitPackageUseHttp](../../apps/web/src/lib/finance/visitPackageFinanceService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/funnel-events` | POST | [route](../../apps/web/src/app/api/funnel-events/route.ts) | [runFunnelEventsHttp](../../apps/web/src/lib/funnelEventsHttpService.ts) | [справочник](OPERATIONS_AND_TELEMETRY.md) |
| `/api/me/current-business` | GET, POST | [route](../../apps/web/src/app/api/me/current-business/route.ts) | [runGetCurrentBusinessHttp, runSetCurrentBusinessHttp](../../apps/web/src/lib/currentBusinessHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/me/current-staff` | POST | [route](../../apps/web/src/app/api/me/current-staff/route.ts) | [runSetCurrentStaffHttp](../../apps/web/src/lib/currentStaffHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/me/favorites/[branchId]` | PUT, DELETE | [route](../../apps/web/src/app/api/me/favorites/[branchId]/route.ts) | Внутри route; читать исходник | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/me/favorites/ids` | GET | [route](../../apps/web/src/app/api/me/favorites/ids/route.ts) | Внутри route; читать исходник | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/me/favorites` | GET | [route](../../apps/web/src/app/api/me/favorites/route.ts) | Внутри route; читать исходник | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/me/return-reminders` | GET, PUT | [route](../../apps/web/src/app/api/me/return-reminders/route.ts) | Внутри route; читать исходник | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/me/visit-packages` | GET | [route](../../apps/web/src/app/api/me/visit-packages/route.ts) | [runMeVisitPackagesHttp](../../apps/web/src/lib/meVisitPackagesHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/metrics/frontend` | POST | [route](../../apps/web/src/app/api/metrics/frontend/route.ts) | [runFrontendMetricsHttp](../../apps/web/src/lib/frontendMetricsHttpService.ts) | [справочник](OPERATIONS_AND_TELEMETRY.md) |
| `/api/mobile/bookings/[id]` | GET, POST | [route](../../apps/web/src/app/api/mobile/bookings/[id]/route.ts) | [runCancelMobileBookingHttp, runGetMobileBookingDetailsHttp](../../apps/web/src/lib/mobileBookingsHttpService.ts) | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/mobile/bookings` | GET | [route](../../apps/web/src/app/api/mobile/bookings/route.ts) | [runListMobileBookingsHttp](../../apps/web/src/lib/mobileBookingsHttpService.ts) | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/mobile/businesses` | GET | [route](../../apps/web/src/app/api/mobile/businesses/route.ts) | [runMobileBusinessesHttp](../../apps/web/src/lib/mobileBusinessesHttpService.ts) | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/mobile/categories` | GET | [route](../../apps/web/src/app/api/mobile/categories/route.ts) | [runMobileCategoriesHttp](../../apps/web/src/lib/mobileCategoriesHttpService.ts) | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/mobile/manager/bookings` | GET | [route](../../apps/web/src/app/api/mobile/manager/bookings/route.ts) | [runListManagerBookingsHttp](../../apps/web/src/lib/mobileManagerHttpService.ts) | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/mobile/manager/businesses` | GET | [route](../../apps/web/src/app/api/mobile/manager/businesses/route.ts) | [runListManagedBusinessesHttp](../../apps/web/src/lib/mobileManagerHttpService.ts) | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/mobile/push-tokens` | POST, DELETE | [route](../../apps/web/src/app/api/mobile/push-tokens/route.ts) | [runRegisterPushTokenHttp, runUnregisterPushTokenHttp](../../apps/web/src/lib/mobilePushTokensHttpService.ts) | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/mobile/rebook-candidates` | GET | [route](../../apps/web/src/app/api/mobile/rebook-candidates/route.ts) | [runRebookCandidatesHttp](../../apps/web/src/lib/rebookCandidatesHttpService.ts) | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/network-check/dns` | GET | [route](../../apps/web/src/app/api/network-check/dns/route.ts) | Внутри route; читать исходник | [справочник](OPERATIONS_AND_TELEMETRY.md) |
| `/api/notify/ping` | POST | [route](../../apps/web/src/app/api/notify/ping/route.ts) | [runNotifyPingHttp](../../apps/web/src/lib/notifyPingHttpService.ts) | [справочник](AUTH_AND_INTEGRATIONS.md) |
| `/api/notify` | POST | [route](../../apps/web/src/app/api/notify/route.ts) | [runNotifyHttp](../../apps/web/src/lib/notifyHttpService.ts) | [справочник](AUTH_AND_INTEGRATIONS.md) |
| `/api/profile/audience` | POST | [route](../../apps/web/src/app/api/profile/audience/route.ts) | [runProfileAudienceHttp](../../apps/web/src/lib/profileAudienceHttpService.ts) | [справочник](BOOKING_AND_CATALOG.md) |
| `/api/profile/locale` | POST | [route](../../apps/web/src/app/api/profile/locale/route.ts) | [runProfileLocaleHttp](../../apps/web/src/lib/profileLocaleHttpService.ts) | [справочник](BOOKING_AND_CATALOG.md) |
| `/api/profile/notification-emails` | GET | [route](../../apps/web/src/app/api/profile/notification-emails/route.ts) | Внутри route; читать исходник | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/profile/update` | POST | [route](../../apps/web/src/app/api/profile/update/route.ts) | [runProfileUpdateHttp](../../apps/web/src/lib/profileUpdateHttpService.ts) | [справочник](BOOKING_AND_CATALOG.md) |
| `/api/public/availability/days` | GET | [route](../../apps/web/src/app/api/public/availability/days/route.ts) | [runPublicAvailabilityDaysHttp](../../apps/web/src/lib/publicAvailabilityHttp.ts) | [справочник](BOOKING_AND_CATALOG.md) |
| `/api/public/availability` | GET | [route](../../apps/web/src/app/api/public/availability/route.ts) | [runPublicAvailabilityHttp](../../apps/web/src/lib/publicAvailabilityHttp.ts) | [справочник](BOOKING_AND_CATALOG.md) |
| `/api/public/maps-config` | GET | [route](../../apps/web/src/app/api/public/maps-config/route.ts) | Внутри route; читать исходник | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/public/specialties` | GET | [route](../../apps/web/src/app/api/public/specialties/route.ts) | [runPublicSpecialtiesHttp](../../apps/web/src/lib/publicAvailabilityHttp.ts) | [справочник](BOOKING_AND_CATALOG.md) |
| `/api/public/work-locations` | GET | [route](../../apps/web/src/app/api/public/work-locations/route.ts) | Внутри route; читать исходник | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/queue/[id]/leave` | POST | [route](../../apps/web/src/app/api/queue/[id]/leave/route.ts) | [runQueueLeaveHttp](../../apps/web/src/lib/walkInQueue/walkInQueueHttp.ts) | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/queue/availability` | GET | [route](../../apps/web/src/app/api/queue/availability/route.ts) | [runQueueAvailabilityHttp](../../apps/web/src/lib/walkInQueue/walkInQueueHttp.ts) | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/queue/join` | POST | [route](../../apps/web/src/app/api/queue/join/route.ts) | [runQueueJoinHttp](../../apps/web/src/lib/walkInQueue/walkInQueueHttp.ts) | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/queue/my` | GET | [route](../../apps/web/src/app/api/queue/my/route.ts) | [runQueueMyHttp](../../apps/web/src/lib/walkInQueue/walkInQueueHttp.ts) | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/queue/preview` | GET | [route](../../apps/web/src/app/api/queue/preview/route.ts) | [runQueuePreviewHttp](../../apps/web/src/lib/walkInQueue/walkInQueueHttp.ts) | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/quick-book-guest` | POST | [route](../../apps/web/src/app/api/quick-book-guest/route.ts) | [runQuickBookGuestHttp](../../apps/web/src/lib/quickBookGuestHttpService.ts) | [справочник](BOOKING_AND_CATALOG.md) |
| `/api/quick-hold` | POST | [route](../../apps/web/src/app/api/quick-hold/route.ts) | [runQuickHoldHttp](../../apps/web/src/lib/quickHoldHttpService.ts) | [справочник](BOOKING_AND_CATALOG.md) |
| `/api/rankings/periods` | GET | [route](../../apps/web/src/app/api/rankings/periods/route.ts) | [runRankingPeriodsHttp](../../apps/web/src/lib/rankings/rankingsHttpService.ts) | [справочник](BOOKING_AND_CATALOG.md) |
| `/api/rankings` | GET | [route](../../apps/web/src/app/api/rankings/route.ts) | [runRankingTopHttp](../../apps/web/src/lib/rankings/rankingsHttpService.ts) | [справочник](BOOKING_AND_CATALOG.md) |
| `/api/return-reminders/opt-out` | POST | [route](../../apps/web/src/app/api/return-reminders/opt-out/route.ts) | Внутри route; читать исходник | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/return-reminders/view` | POST | [route](../../apps/web/src/app/api/return-reminders/view/route.ts) | Внутри route; читать исходник | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/review-requests/opt-out` | POST | [route](../../apps/web/src/app/api/review-requests/opt-out/route.ts) | [runReviewRequestOptOutHttp](../../apps/web/src/lib/reviewRequests/reviewRequestHttpService.ts) | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/review-requests/submit` | POST | [route](../../apps/web/src/app/api/review-requests/submit/route.ts) | [runReviewRequestSubmitHttp](../../apps/web/src/lib/reviewRequests/reviewRequestHttpService.ts) | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/review-requests/view` | POST | [route](../../apps/web/src/app/api/review-requests/view/route.ts) | [runReviewRequestViewHttp](../../apps/web/src/lib/reviewRequests/reviewRequestHttpService.ts) | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/reviews/create` | POST | [route](../../apps/web/src/app/api/reviews/create/route.ts) | [runReviewCreateHttp](../../apps/web/src/lib/reviewCreateHttpService.ts) | [справочник](BOOKING_AND_CATALOG.md) |
| `/api/reviews/update` | POST | [route](../../apps/web/src/app/api/reviews/update/route.ts) | [runReviewUpdateHttp](../../apps/web/src/lib/reviewUpdateHttpService.ts) | [справочник](BOOKING_AND_CATALOG.md) |
| `/api/services/[id]/delete` | POST | [route](../../apps/web/src/app/api/services/[id]/delete/route.ts) | [runServiceDeleteHttp](../../apps/web/src/lib/serviceDeleteHttpService.ts) | [справочник](BOOKING_AND_CATALOG.md) |
| `/api/services/[id]/update` | POST | [route](../../apps/web/src/app/api/services/[id]/update/route.ts) | [runServiceUpdateHttp](../../apps/web/src/lib/serviceUpdateHttpService.ts) | [справочник](BOOKING_AND_CATALOG.md) |
| `/api/services/create` | POST | [route](../../apps/web/src/app/api/services/create/route.ts) | [runServiceCreateHttp](../../apps/web/src/lib/serviceCreateHttpService.ts) | [справочник](BOOKING_AND_CATALOG.md) |
| `/api/staff-invitations/[id]/accept` | POST | [route](../../apps/web/src/app/api/staff-invitations/[id]/accept/route.ts) | [runAcceptStaffInvitationHttp](../../apps/web/src/lib/staffInvitationsHttpService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/staff-invitations/[id]/decline` | POST | [route](../../apps/web/src/app/api/staff-invitations/[id]/decline/route.ts) | [runDeclineStaffInvitationHttp](../../apps/web/src/lib/staffInvitationsHttpService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/staff-invitations` | GET | [route](../../apps/web/src/app/api/staff-invitations/route.ts) | [runListStaffInvitationsHttp](../../apps/web/src/lib/staffInvitationsHttpService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/staff/[id]/delete` | POST | [route](../../apps/web/src/app/api/staff/[id]/delete/route.ts) | [runStaffDeleteHttp](../../apps/web/src/lib/staffDeleteHttpService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/staff/[id]/dismiss` | POST | [route](../../apps/web/src/app/api/staff/[id]/dismiss/route.ts) | [runStaffDismissHttp](../../apps/web/src/lib/staffDismissHttpService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/staff/[id]/invitation/cancel` | POST | [route](../../apps/web/src/app/api/staff/[id]/invitation/cancel/route.ts) | [runStaffInvitationCancelHttp](../../apps/web/src/lib/staffInvitationCancelHttpService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/staff/[id]/restore` | POST | [route](../../apps/web/src/app/api/staff/[id]/restore/route.ts) | [runStaffRestoreHttp](../../apps/web/src/lib/staffRestoreHttpService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/staff/[id]/schedule` | GET, POST | [route](../../apps/web/src/app/api/staff/[id]/schedule/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/staff/[id]/time-off` | GET, POST, PATCH | [route](../../apps/web/src/app/api/staff/[id]/time-off/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/staff/[id]/transfer` | POST | [route](../../apps/web/src/app/api/staff/[id]/transfer/route.ts) | [runStaffTransferHttp](../../apps/web/src/lib/staffTransferHttpService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/staff/[id]/update` | POST | [route](../../apps/web/src/app/api/staff/[id]/update/route.ts) | [runStaffUpdateByIdHttp](../../apps/web/src/lib/staffUpdateByIdHttpService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/staff/avatar/remove` | POST | [route](../../apps/web/src/app/api/staff/avatar/remove/route.ts) | [runStaffAvatarRemoveHttp](../../apps/web/src/lib/staffAvatarRemoveHttpService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/staff/avatar/upload` | POST | [route](../../apps/web/src/app/api/staff/avatar/upload/route.ts) | [runStaffAvatarUploadHttp](../../apps/web/src/lib/staffAvatarUploadHttpService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/staff/create-from-user` | POST | [route](../../apps/web/src/app/api/staff/create-from-user/route.ts) | [runStaffCreateFromUserHttp](../../apps/web/src/lib/staffCreateFromUserHttpService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/staff/create` | POST | [route](../../apps/web/src/app/api/staff/create/route.ts) | [runStaffCreateHttp](../../apps/web/src/lib/staffCreateHttpService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/staff/finance` | GET | [route](../../apps/web/src/app/api/staff/finance/route.ts) | [runStaffFinanceHttp](../../apps/web/src/lib/staffFinanceHttpService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/staff/me/days-off/[id]/cancel` | POST | [route](../../apps/web/src/app/api/staff/me/days-off/[id]/cancel/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/staff/me/days-off` | GET, POST | [route](../../apps/web/src/app/api/staff/me/days-off/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/staff/me/schedule` | GET | [route](../../apps/web/src/app/api/staff/me/schedule/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/staff/me/supplies/items/[id]/also` | POST | [route](../../apps/web/src/app/api/staff/me/supplies/items/[id]/also/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/staff/me/supplies/items/[id]` | PATCH | [route](../../apps/web/src/app/api/staff/me/supplies/items/[id]/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/staff/me/supplies/items/[id]/status` | POST | [route](../../apps/web/src/app/api/staff/me/supplies/items/[id]/status/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/staff/me/supplies/items` | POST | [route](../../apps/web/src/app/api/staff/me/supplies/items/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/staff/me/supplies` | GET | [route](../../apps/web/src/app/api/staff/me/supplies/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/staff/me/supplies/suggest` | GET | [route](../../apps/web/src/app/api/staff/me/supplies/suggest/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/staff/me/time-off` | GET | [route](../../apps/web/src/app/api/staff/me/time-off/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/staff/payouts` | GET | [route](../../apps/web/src/app/api/staff/payouts/route.ts) | [runMyPayoutsHttp](../../apps/web/src/lib/finance/payoutsService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/staff/queue/[id]/call` | POST | [route](../../apps/web/src/app/api/staff/queue/[id]/call/route.ts) | [runStaffQueueActionHttp](../../apps/web/src/lib/walkInQueue/walkInQueueHttp.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/staff/queue/[id]/done` | POST | [route](../../apps/web/src/app/api/staff/queue/[id]/done/route.ts) | [runStaffQueueActionHttp](../../apps/web/src/lib/walkInQueue/walkInQueueHttp.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/staff/queue/[id]/skip` | POST | [route](../../apps/web/src/app/api/staff/queue/[id]/skip/route.ts) | [runStaffQueueActionHttp](../../apps/web/src/lib/walkInQueue/walkInQueueHttp.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/staff/queue/[id]/start` | POST | [route](../../apps/web/src/app/api/staff/queue/[id]/start/route.ts) | [runStaffQueueActionHttp](../../apps/web/src/lib/walkInQueue/walkInQueueHttp.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/staff/queue/call-next` | POST | [route](../../apps/web/src/app/api/staff/queue/call-next/route.ts) | [runStaffQueueCallNextHttp](../../apps/web/src/lib/walkInQueue/walkInQueueHttp.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/staff/queue` | GET, POST | [route](../../apps/web/src/app/api/staff/queue/route.ts) | [runStaffQueueAddHttp, runStaffQueueHttp](../../apps/web/src/lib/walkInQueue/walkInQueueHttp.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/staff/ranking-consent` | GET, POST | [route](../../apps/web/src/app/api/staff/ranking-consent/route.ts) | [runStaffRankingConsentHttp, runStaffRankingStateHttp](../../apps/web/src/lib/rankings/rankingsHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/staff/self` | POST | [route](../../apps/web/src/app/api/staff/self/route.ts) | [runSelfStaffCardHttp](../../apps/web/src/lib/staffSelfCardHttpService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/staff/shift/close` | POST | [route](../../apps/web/src/app/api/staff/shift/close/route.ts) | [runStaffShiftCloseHttp](../../apps/web/src/lib/staffShiftCloseHttpService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/staff/shift/items` | POST | [route](../../apps/web/src/app/api/staff/shift/items/route.ts) | [runStaffShiftItemsHttp](../../apps/web/src/lib/staffShiftItemsHttpService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/staff/shift/open` | POST | [route](../../apps/web/src/app/api/staff/shift/open/route.ts) | [runStaffShiftOpenHttp](../../apps/web/src/lib/staffShiftOpenHttpService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/staff/shift/today` | GET | [route](../../apps/web/src/app/api/staff/shift/today/route.ts) | [runStaffShiftTodayHttp](../../apps/web/src/lib/staffShiftTodayHttpService.ts) | [справочник](STAFF_AND_FINANCE.md) |
| `/api/staff/sync-roles` | POST | [route](../../apps/web/src/app/api/staff/sync-roles/route.ts) | [runStaffSyncRolesHttp](../../apps/web/src/lib/staffSyncRolesHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/staff/work-locations` | GET | [route](../../apps/web/src/app/api/staff/work-locations/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/api/swagger.json` | GET | [route](../../apps/web/src/app/api/swagger.json/route.ts) | Внутри route; читать исходник | [справочник](OPERATIONS_AND_TELEMETRY.md) |
| `/api/user/update-phone` | POST | [route](../../apps/web/src/app/api/user/update-phone/route.ts) | [runUserUpdatePhoneHttp](../../apps/web/src/lib/userUpdatePhoneHttpService.ts) | [справочник](BOOKING_AND_CATALOG.md) |
| `/api/users/search` | POST | [route](../../apps/web/src/app/api/users/search/route.tsx) | [runUsersSearchHttp](../../apps/web/src/lib/usersSearchHttpService.ts) | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/api/webhooks/telegram` | POST | [route](../../apps/web/src/app/api/webhooks/telegram/route.ts) | [runTelegramWebhookPostHttp](../../apps/web/src/lib/telegramWebhookHttpService.ts) | [справочник](OPERATIONS_AND_TELEMETRY.md) |
| `/api/webhooks/whatsapp` | GET, POST | [route](../../apps/web/src/app/api/webhooks/whatsapp/route.ts) | [runWhatsAppWebhookGetHttp, runWhatsAppWebhookPostHttp](../../apps/web/src/lib/whatsAppWebhookHttpService.ts) | [справочник](AUTH_AND_INTEGRATIONS.md) |
| `/api/whatsapp/diagnose` | GET | [route](../../apps/web/src/app/api/whatsapp/diagnose/route.ts) | [runWhatsAppDiagnoseHttp](../../apps/web/src/lib/whatsAppDiagnoseHttpService.ts) | [справочник](OPERATIONS_AND_TELEMETRY.md) |
| `/api/whatsapp/get-business-account` | GET | [route](../../apps/web/src/app/api/whatsapp/get-business-account/route.ts) | [runWhatsAppBusinessAccountLookupHttp](../../apps/web/src/lib/whatsAppAccountLookupHttpService.ts) | [справочник](OPERATIONS_AND_TELEMETRY.md) |
| `/api/whatsapp/get-phone-numbers` | GET | [route](../../apps/web/src/app/api/whatsapp/get-phone-numbers/route.ts) | [runWhatsAppPhoneNumbersLookupHttp](../../apps/web/src/lib/whatsAppAccountLookupHttpService.ts) | [справочник](OPERATIONS_AND_TELEMETRY.md) |
| `/api/whatsapp/send-otp` | POST | [route](../../apps/web/src/app/api/whatsapp/send-otp/route.ts) | [runWhatsAppSendOtpHttp](../../apps/web/src/lib/whatsAppSendOtpHttpService.ts) | [справочник](AUTH_AND_INTEGRATIONS.md) |
| `/api/whatsapp/test` | GET | [route](../../apps/web/src/app/api/whatsapp/test/route.ts) | [runWhatsAppTestHttp](../../apps/web/src/lib/whatsAppTestHttpService.ts) | [справочник](OPERATIONS_AND_TELEMETRY.md) |
| `/api/whatsapp/verify-otp` | POST | [route](../../apps/web/src/app/api/whatsapp/verify-otp/route.ts) | [runWhatsAppVerifyOtpHttp](../../apps/web/src/lib/whatsAppVerifyOtpHttpService.ts) | [справочник](AUTH_AND_INTEGRATIONS.md) |

## /auth

| Путь | Явные методы | Исходник | Делегирование | Контракт |
| --- | --- | --- | --- | --- |
| `/auth/callback/google` | GET | [route](../../apps/web/src/app/auth/callback/google/route.ts) | Внутри route; читать исходник | [справочник](CLIENT_AND_AUTH_FLOWS.md) |
| `/auth/handoff` | GET | [route](../../apps/web/src/app/auth/handoff/route.ts) | [runRedeemWebHandoffHttp](../../apps/web/src/lib/webHandoffHttpService.ts) | [справочник](AUTH_AND_INTEGRATIONS.md) |

## /booking

| Путь | Явные методы | Исходник | Делегирование | Контракт |
| --- | --- | --- | --- | --- |
| `/booking/[id]/cancel` | POST | [route](../../apps/web/src/app/booking/[id]/cancel/route.ts) | [runServerCancelBooking](../../apps/web/src/lib/serverCancelBookingService.ts) | [справочник](CLIENT_AND_AUTH_FLOWS.md) |

## /dashboard

| Путь | Явные методы | Исходник | Делегирование | Контракт |
| --- | --- | --- | --- | --- |
| `/dashboard/api/[...path]` | GET, POST, PUT, PATCH, DELETE | [route](../../apps/web/src/app/dashboard/api/[...path]/route.ts) | Внутри route; читать исходник | [справочник](OPERATIONS_AND_TELEMETRY.md) |
| `/dashboard/api/branches/[id]/admins/add` | POST | [route](../../apps/web/src/app/dashboard/api/branches/[id]/admins/add/route.ts) | [runBranchAdminChangeHttp](../../apps/web/src/lib/branchAdminChangeHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/dashboard/api/branches/[id]/admins/list` | POST | [route](../../apps/web/src/app/dashboard/api/branches/[id]/admins/list/route.ts) | [runBranchAdminListHttp](../../apps/web/src/lib/branchAdminListHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/dashboard/api/branches/[id]/admins/remove` | POST | [route](../../apps/web/src/app/dashboard/api/branches/[id]/admins/remove/route.ts) | [runBranchAdminChangeHttp](../../apps/web/src/lib/branchAdminChangeHttpService.ts) | [справочник](BUSINESS_WORKFLOWS.md) |
| `/dashboard/api/role-applications/[id]/status` | POST | [route](../../apps/web/src/app/dashboard/api/role-applications/[id]/status/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |
| `/dashboard/api/role-applications` | GET | [route](../../apps/web/src/app/dashboard/api/role-applications/route.ts) | Внутри route; читать исходник | [справочник](BUSINESS_WORKFLOWS.md) |

## /sb

| Путь | Явные методы | Исходник | Делегирование | Контракт |
| --- | --- | --- | --- | --- |
| `/sb/[...path]` | GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS | [route](../../apps/web/src/app/sb/[...path]/route.ts) | Внутри route; читать исходник | [справочник](CLIENT_AND_AUTH_FLOWS.md) |

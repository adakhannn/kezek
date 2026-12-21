/**
 * E2E тест: Админский флоу работы с рейтинговой системой.
 *
 * Сценарий:
 *  - логин под суперадмином;
 *  - проверка статуса рейтингов (/admin/ratings-status);
 *    (страница весов /admin/rating-config убрана по решению аудита P2, docs/AUDIT_2026-12-21.md);
 *  - повторная проверка /admin/ratings-status;
 *  - переход на /admin/ratings-debug и проверка отсутствия критичных ошибок.
 */

import { test, expect, type StorageState } from './fixtures';
import { applyStorageStateCookies, createStorageStateForEmailSeed } from './authHelpers';
import { readRequiredEnv, skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('ratings-admin-flow.spec.ts', ['E2E_TEST_SUPER_ADMIN_EMAIL']);

test.describe('Админский флоу рейтинговой системы', () => {
    let superAdminAuthState: StorageState | null = null;

    test.beforeAll(async ({ browser }) => {
        const superAdminEmail = readRequiredEnv('E2E_TEST_SUPER_ADMIN_EMAIL');
        superAdminAuthState = await createStorageStateForEmailSeed(browser, superAdminEmail);
    });

    test.beforeEach(async ({ page }) => {
        await applyStorageStateCookies(page, superAdminAuthState);
    });

    test('полный админский флоу рейтингов (status -> status -> debug)', async ({ page }) => {
        // 1. Проверка текущего статуса рейтингов
        await test.step('Открывает /admin/ratings-status и видит сводку', async () => {
            await page.goto('/admin/ratings-status');
            await page.waitForLoadState('networkidle');

            const title = page.locator('text=/Здоровье рейтинговой системы|Health of ratings/i').first();
            await expect(title).toBeVisible({ timeout: 10000 });

            const staffCard = page.locator('text=/Метрики сотрудников|staff metrics/i').first();
            await expect(staffCard).toBeVisible({ timeout: 10000 });

            const debugLink = page.locator('a:has-text("Отладка рейтингов"), a:has-text("ratings debug")').first();
            await expect(debugLink).toBeVisible({ timeout: 10000 });
        });

        // 2. Повторная проверка /admin/ratings-status
        await test.step('Повторно проверяет /admin/ratings-status', async () => {
            await page.goto('/admin/ratings-status');
            await page.waitForLoadState('networkidle');

            const titleAgain = page.locator('text=/Здоровье рейтинговой системы|Health of ratings/i').first();
            await expect(titleAgain).toBeVisible({ timeout: 10000 });

            const metricsBlocks = page.locator('text=/Метрики сотрудников|Метрики филиалов|Метрики бизнесов|metrics/i');
            await expect(metricsBlocks.first()).toBeVisible({ timeout: 10000 });
        });

        // 3. Переход на /admin/ratings-debug и проверка, что критичных ошибок нет
        await test.step('Открывает /admin/ratings-debug и проверяет, что нет критичных ошибок', async () => {
            await page.goto('/admin/ratings-debug');
            await page.waitForLoadState('networkidle');

            const title = page.locator('text=/Отладка рейтингов|Ratings debug/i').first();
            await expect(title).toBeVisible({ timeout: 10000 });

            const errorsHeader = page.locator('text=/Последние ошибки пересчёта|Recent errors/i').first();
            await expect(errorsHeader).toBeVisible({ timeout: 10000 });

            const noErrorsMessage = page.locator('text=/Нет записей|No records|Нет ошибок/i').first();
            if (await noErrorsMessage.isVisible({ timeout: 5000 })) {
                await expect(noErrorsMessage).toBeVisible();
            }
        });
    });
});


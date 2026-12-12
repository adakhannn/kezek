/**
 * E2E: «Отчёты» of the business dashboard (docs/analytics/REPORTS.md) against the local seeded stack.
 * - the owner opens /dashboard/analytics: the nav says «Отчёты», the bookings section and either each open section
 *   or its lock card render, the presets ask the API for the business's calendar period;
 * - the API refuses a branch of no business with 400 (unless the tariff locks the filters) and a period longer than 366 days with 400.
 * Read-only: nothing in the business changes. Never against production.
 */

import { test, expect } from './fixtures';

import { signInWithEmailSeed } from './authHelpers';
import { readRequiredEnv, skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('reports.spec.ts', ['E2E_TEST_MANAGER_EMAIL']);

type Reports = { period: { from: string; to: string; today: string }; locked: string[] };

test.describe('Отчёты владельца', () => {
    test('owner: sections, presets and refusals', async ({ page }) => {
        await signInWithEmailSeed(page, readRequiredEnv('E2E_TEST_MANAGER_EMAIL'));
        const first = await page.request.get('/api/dashboard/reports');
        expect(first.status(), 'the reports route answers (migration 20261229100000 applied?)').toBe(200);
        const report = ((await first.json()) as { data: Reports }).data;

        await page.goto('/dashboard/analytics');
        await expect(page.getByRole('heading', { level: 1, name: 'Отчёты' })).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId('reports-bookings')).toBeVisible({ timeout: 20_000 });
        for (const section of ['money', 'clients', 'services', 'staff', 'load']) {
            const id = report.locked.includes(section) ? `reports-locked-${section}` : `reports-${section}`;
            await expect(page.getByTestId(id)).toBeVisible();
        }
        await expect(page.getByTestId('reports-as-of')).toContainText('Данные на сейчас');

        const weekRequest = page.waitForRequest((request) => request.url().includes('/api/dashboard/reports?from='));
        await page.getByRole('radio', { name: '7 дней' }).click();
        const week = new URL((await weekRequest).url());
        expect(week.searchParams.get('to')).toBe(report.period.today);

        // With the filters locked by the tariff the branch is ignored (200); otherwise a foreign branch is a 400.
        const foreign = await page.request.get('/api/dashboard/reports?branchId=00000000-0000-4000-8000-00000000dead');
        expect(foreign.status()).toBe(report.locked.includes('filters') ? 200 : 400);
        expect((await page.request.get('/api/dashboard/reports?from=2025-01-01&to=2026-06-01')).status()).toBe(400);
    });
});

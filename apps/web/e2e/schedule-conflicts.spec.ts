/**
 * E2E: a schedule change stopped by clients' bookings lists them (docs/design/SCHEDULE_SIMPLIFICATION.md,
 * step 3). Uses the seeded future bookings of «E2E Мульти»; nothing is saved, the fixture stays as it was.
 *
 * Needs SCHEDULE_V2_ENABLED=true on the local web server (the runner env). Never against production.
 */

import { test, expect } from './fixtures';

import { applyStorageStateCookies, createStorageStateForEmailSeed } from './authHelpers';
import { businessDate } from './flows';
import { readRequiredEnv, skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('schedule-conflicts.spec.ts', ['E2E_TEST_MANAGER_EMAIL']);
// eslint-disable-next-line playwright/no-skipped-test
test.skip(process.env.SCHEDULE_V2_ENABLED !== 'true', 'schedule-conflicts.spec.ts needs SCHEDULE_V2_ENABLED=true (local stack only)');

/** Fixed ids of scripts/e2e-seed.mjs. */
const MASTER = 'e2e00000-0000-4000-8000-000000000032';
const BOOKING = 'e2e00000-0000-4000-8000-000000000055';

test('отсутствие при записях: список клиентов со ссылкой на запись', async ({ page, browser }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await applyStorageStateCookies(page, await createStorageStateForEmailSeed(browser, readRequiredEnv('E2E_TEST_MANAGER_EMAIL')));
    await page.goto(`/dashboard/staff/${MASTER}/schedule`);

    await page.getByText('Отпуск, отсутствия и другой филиал').click();
    const tomorrow = businessDate(1);
    await page.getByLabel('С даты', { exact: true }).fill(tomorrow);
    await page.getByLabel('По дату включительно').fill(tomorrow);
    await page.getByRole('button', { name: 'Проверить отсутствие' }).click();
    await page.getByRole('button', { name: 'Подтвердить отсутствие' }).click();

    const list = page.getByTestId('schedule-conflicts');
    await expect(list).toContainText('На эти даты уже есть записи клиентов');
    const booking = list.getByRole('link', { name: /16:00 · E2E Отмена/ });
    await expect(booking).toContainText('Стрижка');
    await expect(booking).toHaveAttribute('href', `/booking/${BOOKING}#move`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);

    const opened = page.waitForEvent('popup');
    await booking.click();
    await expect((await opened).getByRole('dialog', { name: 'Перенести запись' })).toBeVisible({ timeout: 60_000 });
    // The dates typed on this page are still there.
    await expect(page.getByLabel('С даты', { exact: true })).toHaveValue(tomorrow);
});

/**
 * E2E: a schedule change stopped by clients' bookings lists them (docs/design/SCHEDULE_SIMPLIFICATION.md,
 * step 3). The booking is its own, for «E2E Мастер»; the schedule is not saved.
 */

import { test, expect } from './fixtures';

import { applyStorageStateCookies, createStorageStateForEmailSeed } from './authHelpers';
import { bookForMaster, businessDate } from './flows';
import { readRequiredEnv, skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('schedule-conflicts.spec.ts', ['E2E_TEST_MANAGER_EMAIL', 'E2E_TEST_STAFF_ID']);

test('отсутствие при записях: список клиентов со ссылкой на запись', async ({ page, browser }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 375, height: 812 });
    await applyStorageStateCookies(page, await createStorageStateForEmailSeed(browser, readRequiredEnv('E2E_TEST_MANAGER_EMAIL')));
    const client = `Конфликт ${Date.now()}`;
    const id = await bookForMaster(page, client);
    await page.goto(`/dashboard/staff/${readRequiredEnv('E2E_TEST_STAFF_ID')}/schedule`);

    await page.getByText('Отпуск, отсутствия и другой филиал').click();
    const tomorrow = businessDate(1);
    await page.getByLabel('С даты', { exact: true }).fill(tomorrow);
    await page.getByLabel('По дату включительно').fill(tomorrow);
    await page.getByRole('button', { name: 'Проверить отсутствие' }).click();
    await page.getByRole('button', { name: 'Подтвердить отсутствие' }).click();

    const list = page.getByTestId('schedule-conflicts');
    await expect(list).toContainText('На эти даты есть записи клиентов');
    const booking = list.getByRole('link', { name: new RegExp(` · ${client}`) });
    await expect(booking).toContainText('Стрижка');
    await expect(booking).toHaveAttribute('href', new RegExp(`^/booking/${id}[0-9a-f-]+#move$`));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);

    const opened = page.waitForEvent('popup');
    await booking.click();
    await expect((await opened).getByRole('dialog', { name: 'Перенести запись' })).toBeVisible({ timeout: 60_000 });
    // The dates typed on this page are still there.
    await expect(page.getByLabel('С даты', { exact: true })).toHaveValue(tomorrow);
});

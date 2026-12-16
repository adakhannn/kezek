/**
 * E2E тест: салон переносит запись клиента (docs/BOOKING_CANCELLATION.md).
 * - «Не смогу принять» → управляющий передаёт запись другому мастеру; мастер её больше не видит, история говорит почему;
 * - перенос клиента с аккаунтом на другое время; клиент видит, что было и что стало, и отказывается в одно нажатие.
 *
 * Клиентам в тестах писать некуда, поэтому экран просит предупредить их самим: это тоже проверяется.
 */
import { applyStorageStateCookies, createStorageStateForEmailSeed } from './authHelpers';
import { expect, test, waitForHydration, type Browser, type Page } from './fixtures';
import { bookForMaster, openBookingsTab } from './flows';
import { getBaseUrl, readRequiredEnv, skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('booking-move.spec.ts', ['E2E_TEST_MANAGER_EMAIL', 'E2E_TEST_STAFF_EMAIL', 'E2E_TEST_CLIENT_EMAIL', 'E2E_TEST_CLIENT_SEARCH']);

async function pageAs(browser: Browser, email: string): Promise<Page> {
    const page = await (await browser.newContext({ baseURL: getBaseUrl() })).newPage();
    await applyStorageStateCookies(page, await createStorageStateForEmailSeed(browser, readRequiredEnv(email)));
    return page;
}

async function open(page: Page, path: string) {
    await page.goto(path);
    await waitForHydration(page);
}

/** Confirms the move: nobody can be written to here, so the salon says it told the client. */
async function confirmMove(page: Page) {
    const sheet = page.getByTestId('move-sheet');
    const confirm = page.getByTestId('move-confirm');
    await expect(confirm).toBeDisabled();
    await sheet.getByLabel('Клиент знает о переносе и согласен').check();
    await confirm.click();
    await expect(sheet).toBeHidden({ timeout: 20_000 });
}

test.describe('Салон переносит запись', () => {
    test.describe.configure({ timeout: 180_000 });

    test.beforeEach(async ({ page, browser }) => {
        await applyStorageStateCookies(page, await createStorageStateForEmailSeed(browser, readRequiredEnv('E2E_TEST_MANAGER_EMAIL')));
    });

    test('мастер не сможет принять, управляющий передаёт запись другому', async ({ page, browser }) => {
        const id = await bookForMaster(page, `Передача ${Date.now()}`);
        const master = await pageAs(browser, 'E2E_TEST_STAFF_EMAIL');
        await open(master, '/staff/bookings');
        const href = await master.locator(`a[href^="/booking/${id}"]`).getAttribute('href') ?? '';
        await open(master, href);
        // A master does not move bookings.
        await expect(master.getByTestId('booking-team-move')).toHaveCount(0);
        await master.getByTestId('booking-request-open').click();
        await master.getByRole('dialog').getByRole('radio', { name: 'Не смогу в это время' }).check();
        await master.getByRole('dialog').getByRole('button', { name: 'Отправить', exact: true }).click();
        await expect(master.getByTestId('booking-request-sent')).toBeVisible({ timeout: 20_000 });

        await open(page, href);
        await page.getByTestId('booking-request-move').click();
        const sheet = page.getByTestId('move-sheet');
        await expect(sheet.getByRole('radio', { name: 'E2E Мульти' })).toBeChecked({ timeout: 20_000 });
        await expect(sheet.getByRole('radio', { name: 'Мастер не сможет принять' })).toBeChecked();
        await sheet.getByTestId('slot-grid').getByRole('radio').last().click();
        await confirmMove(page);

        await expect(page.getByTestId('booking-request-decide')).toBeHidden({ timeout: 20_000 });
        await expect(page.getByTestId('booking-details-master')).toContainText('E2E Мульти');
        const moved = page.getByTestId('booking-history-event').filter({ hasText: 'Запись перенесена' });
        await expect(moved).toContainText('E2E Мастер → E2E Мульти');
        await expect(moved).toContainText('Мастер не сможет принять · клиента предупредили сами');

        await open(master, '/staff/bookings');
        await expect(master.locator(`a[href^="/booking/${id}"]`)).toHaveCount(0);
        await master.context().close();
    });

    test('клиент видит перенос и отказывается в одно нажатие', async ({ page, browser }) => {
        const id = await bookForMaster(page, null);
        // From the list of bookings, as the desk works.
        await openBookingsTab(page, 'История и поиск');
        await page.getByLabel('Поиск', { exact: true }).fill(id);
        const row = page.locator('tr', { hasText: id });
        await expect(row).toHaveCount(1, { timeout: 15_000 });
        const href = await row.locator('a[href^="/booking/"]').first().getAttribute('href') ?? '';
        await row.getByRole('button', { name: 'Перенести или сменить мастера' }).click();
        const sheet = page.getByTestId('move-sheet');
        await sheet.getByTestId('slot-grid').getByRole('radio').last().click({ timeout: 20_000 });
        await sheet.getByRole('radio', { name: 'Салон не работает в это время' }).check();
        await confirmMove(page);

        const client = await pageAs(browser, 'E2E_TEST_CLIENT_EMAIL');
        await open(client, href);
        const card = client.getByTestId('booking-moved');
        await expect(card).toContainText('Салон перенёс запись');
        await expect(card).toContainText('Причина: Салон не работает в это время');
        await client.getByTestId('booking-moved-refuse').click();
        await expect(card).toBeHidden({ timeout: 20_000 });
        await expect(client.getByTestId('booking-track-end')).toContainText('Запись отменена');

        await open(page, href);
        await expect(page.getByTestId('booking-history-event').filter({ hasText: 'Запись отменена' })).toContainText('после переноса салоном');
        await client.context().close();
    });
});

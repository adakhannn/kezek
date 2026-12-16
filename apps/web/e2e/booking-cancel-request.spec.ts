/**
 * E2E тест: «Не смогу принять» и «Кто может отменять записи клиентов» (docs/BOOKING_CANCELLATION.md).
 * - мастер сообщает, управляющий видит список и оставляет запись; мастер сообщает снова, управляющий отменяет;
 * - владелец разрешает мастерам отменять, мастер отменяет свою запись сам; настройка возвращается.
 *
 * Записи создаёт владелец через QuickDesk у мастера «E2E Мастер», клиент каждый раз новый.
 */
import { applyStorageStateCookies, createStorageStateForEmailSeed } from './authHelpers';
import { expect, test, waitForHydration, type Browser, type Page } from './fixtures';
import { businessDate, openBookingsTab } from './flows';
import { getBaseUrl, readRequiredEnv, skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('booking-cancel-request.spec.ts', ['E2E_TEST_MANAGER_EMAIL', 'E2E_TEST_STAFF_EMAIL']);

/** The owner books a new client for tomorrow with «E2E Мастер»; returns the start of the booking id. */
async function bookForMaster(page: Page, clientName: string): Promise<string> {
    await openBookingsTab(page, 'Сегодня (QuickDesk)');
    await page.getByLabel('Филиал', { exact: true }).selectOption({ label: 'E2E Филиал Центр' });
    await page.getByRole('button', { name: 'Завтра', exact: true }).click();
    await expect(page.getByLabel('Дата', { exact: true })).toHaveValue(businessDate(1));
    await page.getByLabel('Мастер', { exact: true }).selectOption({ label: 'E2E Мастер' });
    const service = page.getByLabel('Услуга', { exact: true });
    await expect(service.locator('option', { hasText: 'Стрижка' })).toHaveCount(1);
    await service.selectOption({ label: 'Стрижка · 30 мин' });
    const time = page.getByLabel('Время', { exact: true });
    await expect(time).toBeEnabled({ timeout: 15_000 });
    await time.selectOption({ index: 1 });
    await page.getByRole('button', { name: /Новый клиент/ }).click();
    await page.getByPlaceholder('Имя').fill(clientName);
    await page.getByLabel('Телефон').fill('+996555222333');
    await page.getByRole('button', { name: 'Создать запись' }).click();
    const created = page.getByText(/Создана запись #[0-9a-f]{8}/);
    await expect(created).toBeVisible();
    return /#([0-9a-f]{8})/.exec((await created.textContent()) ?? '')?.[1] ?? '';
}

/** A page of the master in their own browser context. */
async function masterPage(browser: Browser): Promise<Page> {
    const context = await browser.newContext({ baseURL: getBaseUrl() });
    const page = await context.newPage();
    await applyStorageStateCookies(page, await createStorageStateForEmailSeed(browser, readRequiredEnv('E2E_TEST_STAFF_EMAIL')));
    return page;
}

async function open(page: Page, path: string) {
    await page.goto(path);
    await waitForHydration(page);
}

/** Picks a reason in the dialog and sends it; the dialog closes. */
async function answerDialog(page: Page, reason: string | null, submit: string) {
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    if (reason) await dialog.getByRole('radio', { name: reason }).check();
    await dialog.getByRole('button', { name: submit, exact: true }).click();
    await expect(dialog).toBeHidden({ timeout: 20_000 });
}

test.describe('«Не смогу принять»', () => {
    test.describe.configure({ timeout: 180_000 });

    test.beforeEach(async ({ page, browser }) => {
        await applyStorageStateCookies(page, await createStorageStateForEmailSeed(browser, readRequiredEnv('E2E_TEST_MANAGER_EMAIL')));
    });

    test('мастер сообщает, управляющий оставляет запись, потом отменяет', async ({ page, browser }) => {
        const client = `Запрос ${Date.now()}`;
        const id = await bookForMaster(page, client);
        const master = await masterPage(browser);

        await open(master, '/staff/bookings');
        const href = await master.locator(`a[href^="/booking/${id}"]`).getAttribute('href') ?? '';
        await open(master, href);
        await expect(master.getByTestId('booking-team-cancel')).toHaveCount(0);
        await master.getByTestId('booking-request-open').click();
        await answerDialog(master, 'Не смогу в это время', 'Отправить');
        await expect(master.getByTestId('booking-request-sent')).toBeVisible({ timeout: 20_000 });

        await open(master, '/staff/bookings');
        await expect(master.getByTestId('staff-booking-asked').first()).toBeVisible();

        await page.goto('/dashboard/bookings');
        await page.getByTestId('cancel-request-row').filter({ hasText: client }).click();
        const decide = page.getByTestId('booking-request-decide');
        await expect(decide).toContainText('не сможет принять', { timeout: 20_000 });
        await waitForHydration(page);
        await page.getByTestId('booking-request-decline').click();
        await expect(decide).toBeHidden({ timeout: 20_000 });

        await open(master, href);
        await master.getByTestId('booking-request-open').click();
        await answerDialog(master, 'Не смогу в это время', 'Отправить');
        await expect(master.getByTestId('booking-request-sent')).toBeVisible({ timeout: 20_000 });

        await page.goto(href);
        await page.getByTestId('booking-request-accept').click();
        // The master's ready-made reason is picked already.
        await answerDialog(page, null, 'Отменить запись');
        await expect(page.getByTestId('booking-request-decide')).toBeHidden({ timeout: 20_000 });

        await master.reload();
        await expect(master.getByTestId('booking-team-actions')).toHaveCount(0);
        await expect(master.locator('body')).toContainText('Отменено');
        await master.context().close();
    });

    test('владелец разрешает мастерам отменять, и мастер отменяет сам', async ({ page, browser }) => {
        const id = await bookForMaster(page, `Отмена мастером ${Date.now()}`);
        const setting = page.getByTestId('booking-cancel-setting');
        await page.goto('/dashboard/settings');
        await setting.getByRole('radio', { name: /Ещё и мастера/ }).check();
        await expect(setting).toContainText('Сохранено.', { timeout: 20_000 });
        try {
            const master = await masterPage(browser);
            await open(master, '/staff/bookings');
            await open(master, await master.locator(`a[href^="/booking/${id}"]`).getAttribute('href') ?? '');
            await master.getByTestId('booking-team-cancel').click();
            await answerDialog(master, 'Мастер не сможет принять', 'Отменить запись');
            await expect(master.getByTestId('booking-team-cancel')).toHaveCount(0, { timeout: 20_000 });
            await expect(master.locator('body')).toContainText('Отменено');
            await master.context().close();
        } finally {
            await page.reload();
            await setting.getByRole('radio', { name: /Владелец, администраторы и менеджеры/ }).check();
            await expect(setting).toContainText('Сохранено.', { timeout: 20_000 });
        }
    });
});

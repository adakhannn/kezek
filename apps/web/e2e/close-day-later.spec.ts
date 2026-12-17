/**
 * E2E: «Закрыть и решить позже» (docs/EXPLICIT_STAFF_SCHEDULES.md).
 * - владелец закрывает завтрашний день мастера, хотя записаны двое; на странице салона времени в этот день нет;
 * - обе записи в «Нужно решить»: одну передают другому мастеру, другую отменяют, и блок про них молчит;
 * - день открыт снова, время на странице салона вернулось;
 * - мастер так закрыть день не может и чужого списка не видит.
 *
 * Needs SCHEDULE_V2_ENABLED=true on the local web server (the runner env). Never against production.
 */
import { applyStorageStateCookies, createStorageStateForEmailSeed } from './authHelpers';
import { expect, test, waitForHydration, type Page } from './fixtures';
import { bookForMaster, businessDate, openPublicBookingTimes, pickStripDay } from './flows';
import { getBaseUrl, readRequiredEnv, skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('close-day-later.spec.ts', ['E2E_TEST_MANAGER_EMAIL', 'E2E_TEST_STAFF_EMAIL', 'E2E_TEST_STAFF_ID', 'E2E_TEST_BUSINESS_ID', 'E2E_TEST_BUSINESS_SLUG']);
// eslint-disable-next-line playwright/no-skipped-test
test.skip(process.env.SCHEDULE_V2_ENABLED !== 'true', 'close-day-later.spec.ts needs SCHEDULE_V2_ENABLED=true (local stack only)');

test.describe.configure({ mode: 'serial', timeout: 240_000 });

type TimeOff = { data?: { items: { id: string; date_from: string; cancelled_at: string | null }[] } };
const endpoint = () => `/api/staff/${readRequiredEnv('E2E_TEST_STAFF_ID')}/time-off`;

/** Opens the day again: cancels the absences of `day` (also what a broken earlier run left). */
async function openDayAgain(page: Page, day: string) {
    const { data } = await (await page.request.get(endpoint())).json() as TimeOff;
    for (const item of data?.items ?? []) {
        if (item.date_from === day && !item.cancelled_at) expect((await page.request.patch(endpoint(), { data: { id: item.id } })).status()).toBe(200);
    }
}

/** The day of the ribbon on the public page, with «E2E Мастер» chosen. */
async function publicDay(page: Page, day: string) {
    await openPublicBookingTimes(page, { slug: readRequiredEnv('E2E_TEST_BUSINESS_SLUG') });
    return page.getByTestId('day-strip').locator(`button[data-day="${day}"]`);
}

test('владелец закрывает день с записями и решает по ним потом', async ({ page, browser }) => {
    await applyStorageStateCookies(page, await createStorageStateForEmailSeed(browser, readRequiredEnv('E2E_TEST_MANAGER_EMAIL')));
    const day = businessDate(1);
    await openDayAgain(page, day);
    const first = `Передать ${Date.now()}`, second = `Отменить ${Date.now()}`;
    await bookForMaster(page, first);
    await bookForMaster(page, second);
    const guest = await (await browser.newContext({ baseURL: getBaseUrl() })).newPage();

    try {
        await page.goto(`/dashboard/staff/${readRequiredEnv('E2E_TEST_STAFF_ID')}/schedule`);
        await waitForHydration(page);
        const name = new Intl.DateTimeFormat('ru', { weekday: 'short', day: 'numeric', month: 'long' }).format(new Date(`${day}T12:00:00`));
        await page.getByRole('button', { name: `Изменить: ${name}` }).click();
        const dialog = page.getByRole('dialog');
        await dialog.getByRole('radio', { name: 'Выходной' }).check();
        await dialog.getByRole('button', { name: 'Сохранить' }).click();
        const conflicts = dialog.getByTestId('schedule-conflicts');
        await expect(conflicts).toContainText(first);
        await expect(conflicts).toContainText(second);
        await expect(conflicts).toContainText('клиенты сами ничего не узнают');
        await dialog.getByRole('button', { name: 'Закрыть и решить позже' }).click();
        await expect(dialog).toBeHidden({ timeout: 20_000 });
        await expect(page.getByText(/Осталось решить по записям: \d+\./)).toBeVisible();
        await expect(page.getByTestId('bookings-to-decide')).toContainText(first);

        // Nobody else can book that day.
        await expect(async () => {
            await expect(await publicDay(guest, day)).toBeDisabled({ timeout: 10_000 });
        }).toPass({ timeout: 90_000 });

        await page.goto('/dashboard/bookings');
        const row = (client: string) => page.getByTestId('booking-to-decide').filter({ hasText: client });
        await expect(row(second)).toContainText('E2E Мастер');
        await page.goto('/dashboard');
        await row(first).getByRole('link', { name: /^Перенести/ }).click();
        const sheet = page.getByTestId('move-sheet');
        await sheet.getByRole('radio', { name: 'E2E Мульти' }).check({ timeout: 60_000 });
        await sheet.getByTestId('slot-grid').getByRole('radio').last().click();
        await sheet.getByRole('radio', { name: 'Мастер не сможет принять' }).check();
        await sheet.getByLabel('Клиент знает о переносе и согласен').check();
        await page.getByTestId('move-confirm').click();
        await expect(sheet).toBeHidden({ timeout: 20_000 });

        await page.goto('/dashboard');
        await expect(row(second)).toBeVisible();
        await expect(row(first)).toHaveCount(0);
        await row(second).getByRole('link', { name: /^Отменить/ }).click();
        const reason = page.getByRole('dialog');
        await reason.getByRole('radio', { name: 'Мастер не сможет принять' }).check({ timeout: 60_000 });
        await reason.getByRole('button', { name: 'Отменить запись', exact: true }).click();
        await expect(reason).toBeHidden({ timeout: 20_000 });

        const read = page.waitForResponse((response) => response.url().includes('/api/bookings/to-decide'));
        await page.goto('/dashboard');
        expect((await read).status()).toBe(200);
        await expect(row(second)).toHaveCount(0);
    } finally {
        await openDayAgain(page, day);
    }
    // The counts of the days are cached for 30 s (publicAvailability).
    await expect(async () => {
        await expect(await publicDay(guest, day)).toBeEnabled({ timeout: 10_000 });
    }).toPass({ timeout: 90_000 });
    await pickStripDay(guest, day);
    await expect(guest.getByTestId('time-slot').first()).toBeVisible({ timeout: 30_000 });
    await guest.context().close();
});

test('мастер не закрывает день над записями и не видит списка', async ({ page, browser }) => {
    await applyStorageStateCookies(page, await createStorageStateForEmailSeed(browser, readRequiredEnv('E2E_TEST_STAFF_EMAIL')));
    const day = businessDate(1);
    expect((await page.request.post(endpoint(), { data: { from: day, to: day, closeWithBookings: true } })).status()).toBe(403);
    const list = await page.request.get(`/api/bookings/to-decide?biz_id=${readRequiredEnv('E2E_TEST_BUSINESS_ID')}`);
    expect(await list.json()).toEqual({ ok: true, bookings: [], total: 0 });
    await page.goto('/staff/schedule');
    await waitForHydration(page);
    await expect(page.getByRole('button', { name: 'Закрыть и решить позже' })).toHaveCount(0);
});

import { expect, type Locator, type Page } from '@playwright/test';

import { createSessionCookies } from './authHelpers';
import { waitForHydration } from './fixtures';
import { getBaseUrl, readRequiredEnv } from './testEnv';

/**
 * Shared steps of the current UI, used by several specs.
 * Dates are business dates: playwright.config.ts sets TZ=Asia/Bishkek, the fixture business zone.
 */

export function businessDate(offsetDays = 0): string {
    const fromEnv = process.env.E2E_TEST_TODAY;
    const base = fromEnv && /^\d{4}-\d{2}-\d{2}$/.test(fromEnv) ? new Date(`${fromEnv}T12:00:00`) : new Date();
    const date = new Date(base.getFullYear(), base.getMonth(), base.getDate() + offsetDays, 12);
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${date.getFullYear()}-${month}-${day}`;
}

/** The row of a published week in `staff_schedule_versions`, every day alike. Written as the system: nobody is told about it. */
export function publishedWeek(owner: { biz_id: string; branch_id: string; staff_id: string }, intervals: { start: string; end: string }[]) {
    return {
        ...owner, kind: 'week', effective_from: businessDate(-60), revision: 1, created_by: '00000000-0000-0000-0000-000000000000',
        days: Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((day) => [day, { intervals, breaks: [] }])),
    };
}

/** «Дальше» in the sticky footer of the public booking flow (/b/[slug]/booking). */
export async function bookingNext(page: Page): Promise<void> {
    const next = page.getByTestId('booking-next');
    await expect(next).toBeEnabled({ timeout: 10_000 });
    await next.click();
}

/** The title of the shown booking step («Время», «Проверка»). */
export async function expectBookingStep(page: Page, title: string): Promise<void> {
    await expect(page.getByTestId('booking-step-title')).toHaveText(title, { timeout: 30_000 });
}

/** Picks a day in the day strip of «Время». */
export async function pickStripDay(page: Page, ymd: string): Promise<void> {
    const day = page.getByTestId('day-strip').locator(`button[data-day="${ymd}"]`);
    await expect(day).toBeEnabled({ timeout: 30_000 });
    await day.click();
    await expect(day).toHaveAttribute('aria-checked', 'true');
}

/** The texts the steps below look for; the Russian page unless a spec walks another language. */
export type BookingTexts = { time: string; review: string; guest: string; name: string; phone: string; book: string; created: string };

const RUSSIAN_TEXTS: BookingTexts = {
    time: 'Время',
    review: 'Проверка',
    guest: 'Запись без регистрации',
    name: 'Ваше имя',
    phone: 'Телефон',
    book: 'Записаться',
    created: 'Вы записаны',
};

type BookingWalk = {
    slug: string;
    day: string;
    /** Services of the master to add to the visit, by Russian name. */
    services?: string[];
};

/**
 * Direction C (docs/design/CLIENT_DESIGN_DIRECTION.md §4): ticks `services` on the salon page of the fixture
 * branch, «Выбрать время» opens the flow at «Время», the master sheet picks «E2E Мастер», then `day` is
 * chosen in the ribbon. Returns the first free time of that day (not clicked).
 */
export async function walkPublicBookingToSlots(page: Page, { slug, day, services }: BookingWalk, texts = RUSSIAN_TEXTS) {
    await openPublicBookingTimes(page, { slug, services }, texts);
    await pickStripDay(page, day);
    const slot = page.getByTestId('time-slot').first();
    await expect(slot).toBeVisible({ timeout: 30_000 });
    return slot;
}

/** The steps before the day: «Время» with «E2E Мастер» chosen. */
export async function openPublicBookingTimes(page: Page, { slug, services = ['Стрижка'] }: Omit<BookingWalk, 'day'>, texts = RUSSIAN_TEXTS): Promise<void> {
    // branch-map.spec adds branches to this business: open the fixture branch, as a home row link does.
    await page.goto(`/b/${slug}?branch=${readRequiredEnv('E2E_TEST_BRANCH_ID')}`);
    await expect(page.getByTestId('services-section')).toBeVisible({ timeout: 30_000 });
    for (const name of services) {
        const row = page.getByRole('checkbox', { name: new RegExp(`^${name}`) });
        await expect(row).toBeVisible({ timeout: 10_000 });
        // The first click can land before hydration under `next dev`; repeat until it is ticked.
        await expect(async () => {
            if ((await row.getAttribute('aria-checked')) !== 'true') await row.click();
            await expect(row).toHaveAttribute('aria-checked', 'true', { timeout: 2_000 });
        }).toPass({ timeout: 20_000 });
    }
    // Desktop shows the summary card's button, phones the bottom bar.
    const desktop = page.getByTestId('choose-time-desktop');
    await ((await desktop.isVisible()) ? desktop : page.getByTestId('choose-time')).click();

    await expectBookingStep(page, texts.time);
    await expect(page.getByTestId('booking-context')).toContainText('E2E Филиал Центр');

    // The master chip opens the sheet; «Любой мастер» is first, then the masters.
    const masterChip = page.getByTestId('choice-chips').locator('[data-chip="master"]');
    await expect(async () => {
        if (!(await page.getByTestId('booking-master-sheet').isVisible())) await masterChip.click();
        await expect(page.getByTestId('booking-master-sheet')).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
    await page.getByTestId('master-card').filter({ hasText: 'E2E Мастер' }).click();
    await expect(page.getByTestId('booking-master-sheet')).toBeHidden({ timeout: 10_000 });
    await expect(masterChip).toContainText('E2E Мастер');
}

/** Chooses `slot` and opens «Проверка», the only confirmation of the flow. */
export async function reviewBooking(page: Page, slot: Locator, texts = RUSSIAN_TEXTS): Promise<void> {
    await slot.click();
    await expect(slot).toHaveAttribute('aria-checked', 'true');
    await bookingNext(page);
    await expectBookingStep(page, texts.review);
}

/** «Записаться» on «Проверка». */
export async function submitBooking(page: Page): Promise<void> {
    const submit = page.getByTestId('booking-submit');
    await expect(submit).toBeEnabled({ timeout: 10_000 });
    await submit.click();
}

/** Guest path after a slot click: "without registration", name and phone, book. */
export async function completeGuestBooking(page: Page, name: string, phone: string, texts = RUSSIAN_TEXTS): Promise<void> {
    await page.getByRole('dialog').getByRole('button', { name: texts.guest }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(texts.name).fill(name);
    await dialog.getByLabel(new RegExp(`^${texts.phone}`)).fill(phone);
    await dialog.getByRole('button', { name: texts.book, exact: true }).click();
}

/** The booking receipt page the flows redirect to. */
export async function expectBookingReceipt(page: Page): Promise<string> {
    await page.waitForURL(/\/booking\/[0-9a-f-]{36}/, { timeout: 20_000 });
    const id = /\/booking\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? '';
    await expect(page.locator('h1').first()).toBeVisible({ timeout: 15_000 });
    return id;
}

/** The booking page right after the flow created the booking: «Вы записаны» above the details. */
export async function expectBookingCreated(page: Page, texts = RUSSIAN_TEXTS): Promise<string> {
    // The heading below waits for the page itself; the load event can lag behind under `next dev`.
    await page.waitForURL(/\/booking\/[0-9a-f-]{36}\?created=1/, { timeout: 45_000, waitUntil: 'commit' });
    const id = /\/booking\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? '';
    await expect(page.getByRole('heading', { level: 1, name: texts.created })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('booking-success-when')).toBeVisible();
    return id;
}

/** Opens a tab of the dashboard bookings workspace (День / Все записи), or its form «Новая запись». */
export async function openBookingsTab(
    page: Page,
    tab: 'День' | 'Все записи' | 'Новая запись',
): Promise<void> {
    await page.goto('/dashboard/bookings');
    if (tab === 'Новая запись') {
        const open = page.getByRole('button', { name: tab, exact: true });
        await expect(open).toBeVisible({ timeout: 30_000 });
        await expect(async () => {
            if (await open.isVisible()) await open.click();
            await expect(page.getByRole('heading', { name: tab, exact: true })).toBeVisible({ timeout: 2_000 });
        }).toPass({ timeout: 20_000 });
        return;
    }
    const button = page.getByRole('tab', { name: tab, exact: true });
    await expect(button).toBeVisible({ timeout: 30_000 });
    // Clicks before hydration under `next dev` are lost; repeat until the tab is selected.
    await expect(async () => {
        await button.click();
        await expect(button).toHaveAttribute('aria-selected', 'true', { timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
}

/** Reopens today's closed shift of E2E_TEST_STAFF_ID as the manager (staff cannot reopen their own). */
async function reopenShiftAsManager(page: Page): Promise<void> {
    const browser = page.context().browser();
    if (!browser) throw new Error('No browser to open the manager context');
    const context = await browser.newContext({ baseURL: getBaseUrl() });
    try {
        await context.addCookies(await createSessionCookies(readRequiredEnv('E2E_TEST_MANAGER_EMAIL')));
        const manager = await context.newPage();
        await manager.goto(`/dashboard/staff/${readRequiredEnv('E2E_TEST_STAFF_ID')}/finance`);
        await waitForHydration(manager);
        await ensureShiftOpen(manager);
    } finally {
        await context.close();
    }
}

/** Closing a shift asks first: press «Закрыть смену», then confirm it in the dialog. */
export async function confirmShiftClose(page: Page): Promise<void> {
    await page.getByRole('button', { name: 'Закрыть смену' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Закрыть смену' }).click();
}

/**
 * Staff finance workspace (/staff/finance or the manager's copy): makes today's shift open.
 * Earlier specs may have closed it; the manager's page offers "reopen", the staff page does not.
 */
export async function ensureShiftOpen(page: Page): Promise<void> {
    const open = page.getByRole('button', { name: 'Открыть смену' });
    const reopen = page.getByRole('button', { name: /^Переоткрыть/ });
    const close = page.getByRole('button', { name: 'Закрыть смену' });
    const closed = page.getByText('Закрыта', { exact: true });
    const settle = async () => {
        await expect(async () => {
            // A slow first load under `next dev` can hit the page's 8 s finance timeout; retry it.
            const retry = page.getByRole('button', { name: 'Попробовать снова' });
            if (await retry.isVisible()) await retry.click();
            await page.getByRole('button', { name: /^Текущая смена/ }).first().click();
            await expect(page.getByText('Ошибка загрузки данных')).toHaveCount(0, { timeout: 2_000 });
            await expect(open.or(reopen).or(close).or(closed).first()).toBeVisible({ timeout: 3_000 });
        }).toPass({ timeout: 45_000 });
    };
    await settle();
    if (await open.isVisible()) await open.click();
    else if (await reopen.isVisible()) await reopen.click();
    else if (!(await close.isVisible())) {
        await reopenShiftAsManager(page);
        await page.reload();
        await settle();
    }
    await expect(close).toBeVisible({ timeout: 20_000 });
}

/** Adds a walk-in client to the open shift and saves it. */
export async function addShiftClient(
    page: Page,
    { name, service, amount }: { name: string; service: string; amount: number },
): Promise<void> {
    const form = page
        .locator('div')
        .filter({ has: page.getByRole('heading', { name: 'Редактирование клиента' }) })
        .filter({ has: page.getByPlaceholder('Введите имя клиента') })
        .last();
    // Under `next dev` a click can land before the tab or the button is interactive and open nothing:
    // repeat the two clicks until the form is there.
    await expect(async () => {
        await page.getByRole('button', { name: /^Клиенты/ }).first().click();
        if (!(await form.getByPlaceholder('Введите имя клиента').isVisible())) {
            await page.getByRole('button', { name: 'Добавить клиента' }).first().click();
        }
        await expect(form.getByPlaceholder('Введите имя клиента')).toBeVisible({ timeout: 5_000 });
    }).toPass({ timeout: 60_000 });
    await form.getByPlaceholder('Введите имя клиента').fill(name);
    await form.getByRole('checkbox', { name: service, exact: true }).check();
    await form.locator('input[type="number"]').first().fill(String(amount));
    await form.getByRole('button', { name: 'Сохранить', exact: true }).click();
    await expect(page.getByText(name, { exact: true }).first()).toBeVisible({ timeout: 15_000 });
}

/** Manager stats of one staff member for one business day; returns that day's shift card. */
export async function openStaffShiftOfDay(page: Page, staffId: string, ymd: string) {
    await page.goto(`/dashboard/staff/${staffId}/finance/stats`);
    const dayButton = page.getByRole('button', { name: 'День', exact: true });
    await expect(dayButton).toBeEnabled({ timeout: 20_000 });
    await dayButton.click();
    const dateInput = page.getByLabel('Выбрать дату');
    if ((await dateInput.inputValue()) !== ymd) {
        const statsResponse = page.waitForResponse(
            (response) => response.url().includes(`/api/dashboard/staff/${staffId}/finance/stats`) && response.url().includes(ymd),
        );
        await dateInput.fill(ymd);
        expect((await statsResponse).status()).toBe(200);
    }
    const label = ymd.split('-').reverse().join('.');
    // The card is the innermost block holding the header button that starts with the shift date.
    const header = page.getByRole('button', { name: new RegExp(`^${label.replace(/\./g, '\\.')}`) });
    const card = page.locator('div').filter({ has: header }).last();
    await expect(card).toBeVisible();
    return card;
}

/** An amount of the shift summary ("Итого сотруднику за смену", …) as a number. In `main`: the footer says «Бизнесу» too. */
export async function shiftSummaryAmount(page: Page, label: string): Promise<number> {
    const value = page.getByRole('main').getByText(label, { exact: true }).locator('xpath=following-sibling::div[1]');
    await expect(value).toBeVisible();
    const text = (await value.textContent()) ?? '';
    return Number(text.replace(/[^\d,.-]/g, '').replace(',', '.'));
}

/** A service of the form of a new booking, by its name: the option also says the minutes and, to the owner, the price. */
export async function chooseService(page: Page, name = 'Стрижка') {
    const service = page.getByLabel('Услуга', { exact: true });
    const option = service.locator('option', { hasText: name });
    await expect(option).toHaveCount(1);
    await service.selectOption(await option.getAttribute('value'));
}

/** The owner books a client for tomorrow with «E2E Мастер»: a new guest, or (null) the account of the seed. Returns the start of the booking id. */
export async function bookForMaster(page: Page, clientName: string | null): Promise<string> {
    await openBookingsTab(page, 'Новая запись');
    await page.getByLabel('Филиал', { exact: true }).selectOption({ label: 'E2E Филиал Центр' });
    await page.getByRole('button', { name: 'Завтра', exact: true }).click();
    await expect(page.getByLabel('Дата', { exact: true })).toHaveValue(businessDate(1));
    await page.getByLabel('Мастер', { exact: true }).selectOption({ label: 'E2E Мастер' });
    await chooseService(page);
    const time = page.getByLabel('Время', { exact: true });
    await expect(time).toBeEnabled({ timeout: 15_000 });
    await time.selectOption({ index: 1 });
    if (clientName === null) {
        await page.getByRole('button', { name: /Существующий/ }).click();
        await page.getByPlaceholder(/Поиск: \+996/).fill(readRequiredEnv('E2E_TEST_CLIENT_SEARCH'));
        await page.getByRole('button', { name: /E2E Клиент/ }).click();
        await expect(page.getByText('Клиент найден')).toBeVisible();
    } else {
        await page.getByRole('button', { name: /Новый клиент/ }).click();
        await page.getByPlaceholder('Имя').fill(clientName);
        await page.getByLabel('Телефон').fill('+996555222333');
    }
    await page.getByRole('button', { name: 'Создать запись' }).click();
    const created = page.getByText(/Создана запись #[0-9a-f]{8}/);
    await expect(created).toBeVisible();
    return /#([0-9a-f]{8})/.exec((await created.textContent()) ?? '')?.[1] ?? '';
}

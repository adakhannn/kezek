/**
 * E2E: владелец выключает раздел «Финансы» (docs/BUSINESS_SECTIONS.md, «Финансы выключены»).
 * - нельзя выключить при открытой смене и при долге мастеру; ссылка ведёт к выплате с готовой суммой;
 * - выключено: у мастера нет смены, он сам отмечает «Пришёл»; в «Финансах» — «Раздел выключен» и прошлые периоды;
 * - включили снова: отчёт называет дни без сумм.
 *
 * Свой салон, владелец и мастер на каждый запуск: выключенный раздел не мешает другим сценариям.
 */
import { expect, test, waitForHydration, type Page } from './fixtures';
import { addShiftClient, confirmShiftClose, ensureShiftOpen } from './flows';
import { createOwnSalon, OWN_SALON_ENV, openPage as open, pageOf } from './ownSalon';
import { skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('finance-section.spec.ts', OWN_SALON_ENV);

/** «Финансы» on the sections screen: the switch answers with a dialog, the reasons or the question. */
async function pressFinance(page: Page) {
    await open(page, '/dashboard/settings/sections');
    await page.getByTestId('section-switch-finance').click();
}

test('владелец выключает «Финансы»: отказы, «Пришёл» мастера, дни без сумм', async ({ browser }) => {
    test.setTimeout(300_000);
    const salon = await createOwnSalon({ tag: 'finance', name: 'E2E Салон без финансов', master: 'E2E Мастер финансов', visitor: 'E2E Без суммы' });
    const owner = await pageOf(browser, salon.owner);
    const master = await pageOf(browser, salon.master);

    await test.step('открытая смена: выключить нельзя', async () => {
        await open(master, '/staff/finance');
        await ensureShiftOpen(master);
        await addShiftClient(master, { name: 'Клиент смены', service: 'Стрижка', amount: 1000 });
        await pressFinance(owner);
        await expect(owner.getByTestId('finance-off-blocked-shifts')).toContainText('E2E Мастер финансов');
        await owner.getByRole('button', { name: 'Понятно' }).click();
    });

    await test.step('долг мастеру: ссылка открывает выплату с готовой суммой', async () => {
        await master.getByRole('button', { name: /^Текущая смена/ }).first().click();
        await confirmShiftClose(master);
        await expect(master.getByText('Закрыта', { exact: true })).toBeVisible({ timeout: 20_000 });
        await pressFinance(owner);
        // «Всё время» asks from 2020: the business never switched finance off, so there is nothing to warn about.
        const answered = master.waitForResponse((response) => response.url().includes('/api/me/finance-off-periods') && response.url().includes('from=2020-01-01'));
        await master.getByRole('button', { name: /^Статистика/ }).first().click();
        await master.getByRole('button', { name: 'Всё время', exact: true }).click();
        expect((await answered).status()).toBe(200);
        await expect(master.getByTestId('finance-off-unknown')).toHaveCount(0);
        await expect(master.getByTestId('finance-off-note')).toHaveCount(0);
        await expect(owner.getByTestId('finance-off-blocked-debts')).toContainText('E2E Мастер финансов');
        await owner.getByRole('link', { name: 'Записать выплату' }).click();
        await owner.waitForURL(/\/finance\/stats\?payout=600/, { waitUntil: 'commit' });
        const payouts = owner.getByTestId('staff-payouts');
        await expect(payouts.locator('input[type="number"], input[inputmode="decimal"]').first()).toHaveValue('600', { timeout: 30_000 });
        // Nothing is recorded until the owner presses «Записать».
        await waitForHydration(owner);
        await payouts.getByRole('button', { name: 'Записать', exact: true }).click();
        await expect(payouts).toContainText('Выплата записана', { timeout: 20_000 });
    });

    await test.step('выключено', async () => {
        await pressFinance(owner);
        const dialog = owner.getByRole('dialog');
        await expect(dialog.getByTestId('sections-finance-lost')).toContainText('внести их позже нельзя');
        await dialog.getByRole('button', { name: 'Выключить', exact: true }).click();
        await expect(owner.getByText('Сохранено').first()).toBeVisible({ timeout: 20_000 });

        await open(owner, '/dashboard/finance');
        await expect(owner.getByText('Раздел «Финансы» выключен').first()).toBeVisible();
        await owner.getByRole('link', { name: 'Посмотреть прошлые периоды' }).click();
        await owner.waitForURL(/past=1/, { waitUntil: 'commit' });
        await expect(owner.getByText('прошлые периоды можно только смотреть')).toBeVisible({ timeout: 30_000 });
        // Today has a closed shift, so there are sums, and the note does not deny them.
        await expect(owner.getByTestId('finance-off-note').first()).toContainText('раздел «Финансы» выключен.', { timeout: 30_000 });
        await expect(owner.getByTestId('finance-off-note').first()).not.toContainText('сумм нет');
    });

    await test.step('мастер отмечает свой визит сам', async () => {
        await open(master, '/staff/finance');
        await expect(master.getByText('Раздел «Финансы» выключен').first()).toBeVisible();
        await expect(master.getByRole('button', { name: 'Открыть смену' })).toHaveCount(0);
        await open(master, '/staff/bookings');
        await expect(master.getByTestId('own-visit-hint')).toBeVisible();
        const mark = master.getByTestId('own-visit-mark');
        if (!(await mark.first().isVisible())) await master.getByRole('button', { name: /Прошедшие/ }).click();
        await mark.first().click();
        await master.getByRole('dialog').getByRole('button', { name: 'Пришёл', exact: true }).click();
        await expect(master.getByText('Визит отмечен')).toBeVisible({ timeout: 20_000 });
        await expect(mark).toHaveCount(0, { timeout: 20_000 });
    });

    await test.step('включили снова: день без сумм назван, смена открывается', async () => {
        await open(owner, '/dashboard/finance');
        await owner.getByTestId('section-turn-on').click();
        await expect(owner.getByTestId('finance-off-note').first()).toContainText('Визитов без сумм: 1.', { timeout: 40_000 });
        await open(master, '/staff/bookings');
        await expect(master.getByTestId('own-visit-hint')).toHaveCount(0);
    });

    await owner.context().close();
    await master.context().close();
});

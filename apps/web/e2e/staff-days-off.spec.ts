/**
 * E2E: staff day-off picks (day-off SPEC v3, CONTRACT §4) on the website.
 * - the owner turns the feature on and switches the seeded master to «Выбирает сам» with a limit of 1;
 * - the master picks a day of next week on /staff/schedule, sees «Мой выходной» and the used limit;
 * - the owner sees the pick on the board and in the log, removes it; the master sees the day free again.
 *
 * Runs only against a local stack whose web server has SCHEDULE_V2_ENABLED=true and DAY_OFF_PICKS_ENABLED=true
 * (set both in the runner env: the webServer inherits it). Never against production.
 * E2E_DAY_OFF_SCREENSHOTS=<dir> also saves 375 px and desktop screenshots of both screens.
 */

import path from 'node:path';

import { test, expect, type Page, type StorageState } from './fixtures';

import { applyStorageStateCookies, createStorageStateForEmailSeed } from './authHelpers';
import { readRequiredEnv, skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('staff-days-off.spec.ts', ['E2E_TEST_MANAGER_EMAIL', 'E2E_TEST_STAFF_EMAIL', 'E2E_TEST_STAFF_ID']);
// eslint-disable-next-line playwright/no-skipped-test
test.skip(process.env.DAY_OFF_PICKS_ENABLED !== 'true' || process.env.SCHEDULE_V2_ENABLED !== 'true',
    'staff-days-off.spec.ts needs SCHEDULE_V2_ENABLED=true and DAY_OFF_PICKS_ENABLED=true (local stack only)');

const shots = process.env.E2E_DAY_OFF_SCREENSHOTS;

async function shoot(page: Page, name: string) {
    if (!shots) return;
    for (const [suffix, size] of [['375', { width: 375, height: 812 }], ['desktop', { width: 1366, height: 900 }]] as const) {
        await page.setViewportSize(size);
        await page.screenshot({ path: path.join(shots, `${name}-${suffix}.png`), fullPage: true });
    }
    await page.setViewportSize({ width: 1280, height: 800 });
}

type Board = { ok: boolean; data?: { window: { isOpen: boolean }; groups: { days: { date: string; occupants: { staffId: string; claimId?: string }[] }[] }[] } };

/** Removes the master's active picks of next week (a previous run may have left one). */
async function releaseNextWeek(page: Page, staffId: string) {
    const board = await (await page.request.get('/api/dashboard/days-off')).json() as Board;
    for (const day of board.data?.groups.flatMap((group) => group.days) ?? []) {
        for (const occupant of day.occupants) {
            if (occupant.staffId === staffId && occupant.claimId) {
                await page.request.post(`/api/dashboard/days-off/${occupant.claimId}/cancel`, { data: {} });
            }
        }
    }
}

test.describe('Выходные по выбору мастера', () => {
    let managerState: StorageState | null = null;
    let staffState: StorageState | null = null;
    const staffId = readRequiredEnv('E2E_TEST_STAFF_ID');

    test.beforeAll(async ({ browser }) => {
        managerState = await createStorageStateForEmailSeed(browser, readRequiredEnv('E2E_TEST_MANAGER_EMAIL'));
        staffState = await createStorageStateForEmailSeed(browser, readRequiredEnv('E2E_TEST_STAFF_EMAIL'));
    });

    test('руководитель включает выбор, мастер берёт выходной, руководитель снимает', async ({ browser }) => {
        const managerContext = await browser.newContext();
        const manager = await managerContext.newPage();
        await applyStorageStateCookies(manager, managerState);

        // Settings: feature on, the master picks own days with a limit of 1.
        await manager.goto('/dashboard/staff/days-off');
        await expect(manager.getByRole('heading', { name: 'Выходные команды', level: 1 })).toBeVisible();
        const enabled = manager.getByTestId('days-off-enabled');
        await expect(enabled).toBeVisible();
        if (!await enabled.isChecked()) {
            await enabled.click();
            await expect(manager.getByText('Сохранено')).toBeVisible();
        }
        await expect(enabled).toBeChecked();
        const row = manager.getByTestId(`days-off-staff-${staffId}`);
        const mode = row.getByRole('combobox').first();
        if (await mode.inputValue() !== 'pick') {
            await mode.selectOption('pick');
            await expect(manager.getByText('Сохранено')).toBeVisible();
            // A master with regular days off left is offered «Заполнить по часам филиала».
            const later = manager.getByRole('button', { name: 'Позже' });
            if (await later.isVisible()) await later.click();
        }
        await expect(mode).toHaveValue('pick');
        const quota = row.getByRole('combobox').nth(1);
        if (await quota.inputValue() !== '1') {
            await quota.selectOption('1');
            await expect(manager.getByText('Сохранено')).toBeVisible();
        }
        await expect(quota).toHaveValue('1');

        const board = await (await manager.request.get('/api/dashboard/days-off')).json() as Board;
        // eslint-disable-next-line playwright/no-skipped-test
        test.skip(board.data?.window.isOpen !== true, 'next week is not open yet (Monday before 10:00 local)');
        await releaseNextWeek(manager, staffId);

        // The master picks the first free day of next week.
        const staffContext = await browser.newContext();
        const staff = await staffContext.newPage();
        await applyStorageStateCookies(staff, staffState);
        await staff.goto('/staff/schedule');
        const block = staff.getByTestId('staff-days-off');
        await expect(block.getByRole('heading', { name: 'Выходные' })).toBeVisible();
        await expect(block.getByTestId('days-off-status')).toHaveText('Выбрать и изменить можно до конца воскресенья');
        await expect(block.getByTestId('days-off-quota')).toHaveText('Выбрано 0 из 1');
        await shoot(staff, 'staff-days-off-free');

        const freeDay = block.locator('li[data-state="free"]').first();
        const date = await freeDay.getAttribute('data-date');
        expect(date).toBeTruthy();
        await freeDay.getByRole('button', { name: 'Взять выходной' }).click();
        const dialog = staff.getByRole('dialog');
        await expect(dialog).toContainText('Онлайн-запись к вам на этот день закроется');
        await dialog.getByRole('button', { name: 'Взять выходной' }).click();
        await expect(block.getByRole('status')).toContainText('Выходной ваш:');
        const picked = block.locator(`li[data-date="${date}"]`);
        await expect(picked).toHaveAttribute('data-state', 'mine');
        await expect(picked).toContainText('Мой выходной');
        await expect(block.getByTestId('days-off-quota')).toHaveText('Выбрано 1 из 1');
        // The limit is used: no other day can be taken.
        await expect(block.getByRole('button', { name: 'Взять выходной' })).toHaveCount(0);
        await shoot(staff, 'staff-days-off-mine');

        // The owner sees the pick on the board and in the log, then removes it.
        await manager.reload();
        const cell = manager.locator(`[data-testid="days-off-group"] li[data-date="${date}"]`);
        await expect(cell).toContainText('Выбрал(а) сам(а)');
        await expect(manager.getByTestId('days-off-log')).toContainText('выбрал(а)');
        await shoot(manager, 'dashboard-days-off-board');
        await cell.getByRole('button', { name: 'Снять выходной' }).click();
        await manager.getByRole('dialog').getByRole('button', { name: 'Снять выходной' }).click();
        await expect(manager.getByText('Выходной снят')).toBeVisible();
        await expect(cell).not.toContainText('Выбрал(а) сам(а)');
        await expect(manager.getByTestId('days-off-log')).toContainText('снял(а) выходной');

        await staff.reload();
        await expect(staff.locator(`[data-testid="staff-days-off"] li[data-date="${date}"]`)).toHaveAttribute('data-state', 'free');
        await expect(staff.getByTestId('days-off-quota')).toHaveText('Выбрано 0 из 1');

        await staffContext.close();
        await managerContext.close();
    });
});

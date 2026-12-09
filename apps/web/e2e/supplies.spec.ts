/**
 * E2E: «Закупки» (supplies SPEC v1) on the website.
 * - the owner adds an item on /dashboard/supplies; the master adds one on /staff/supplies and, adding a name
 *   that is already listed, answers «Тоже нужно»;
 * - the owner starts the purchase, ticks one item bought, marks one «Не нашёл», removes one and takes it back
 *   with «Отменить», finishes with an amount and the prefilled next date: the not-found item is carried over;
 * - the history lists the finished purchase and opens it.
 *
 * Runs only against a local stack whose web server has SUPPLIES_ENABLED=true (set it in the runner env: the
 * webServer inherits it). Never against production. Names carry a run suffix, so the spec can run again.
 * E2E_SUPPLIES_SCREENSHOTS=<dir> also saves 375 px and desktop screenshots of both pages.
 */

import path from 'node:path';

import { test, expect, type Page, type StorageState } from './fixtures';

import { applyStorageStateCookies, createStorageStateForEmailSeed } from './authHelpers';
import { readRequiredEnv, skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('supplies.spec.ts', ['E2E_TEST_MANAGER_EMAIL', 'E2E_TEST_STAFF_EMAIL']);
// eslint-disable-next-line playwright/no-skipped-test
test.skip(process.env.SUPPLIES_ENABLED !== 'true', 'supplies.spec.ts needs SUPPLIES_ENABLED=true (local stack only)');

const shots = process.env.E2E_SUPPLIES_SCREENSHOTS;

async function shoot(page: Page, name: string) {
    if (!shots) return;
    for (const [suffix, size] of [['375', { width: 375, height: 812 }], ['desktop', { width: 1366, height: 900 }]] as const) {
        await page.setViewportSize(size);
        await page.screenshot({ path: path.join(shots, `${name}-${suffix}.png`), fullPage: true });
    }
    await page.setViewportSize({ width: 1280, height: 800 });
}

type Board = { ok: boolean; data?: { branchId: string; board: { round: { id: string | null; status: string }; items: { id: string; status: string }[] } } };

/** The list of the seeded branch starts empty and open: stop a purchase left by a run, remove what is left. */
async function resetBoard(page: Page) {
    await page.request.put('/api/dashboard/supplies/settings', { data: { staffCanAdd: true } });
    const board = await (await page.request.get('/api/dashboard/supplies')).json() as Board;
    const data = board.data;
    expect(data, 'the supplies board answers (is SUPPLIES_ENABLED set and the migration applied?)').toBeTruthy();
    if (!data) return;
    if (data.board.round.status === 'shopping' && data.board.round.id) {
        await page.request.post('/api/dashboard/supplies/round/stop', { data: { branchId: data.branchId, roundId: data.board.round.id } });
    }
    for (const item of data.board.items) {
        if (item.status === 'removed' || item.status === 'carried') continue;
        await page.request.post(`/api/dashboard/supplies/items/${item.id}/status`, { data: { status: 'removed', clientOpId: crypto.randomUUID() } });
    }
}

async function addItem(page: Page, name: string, urgency?: 'Закончилось' | 'Заканчивается') {
    await page.getByTestId('supplies-add').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Добавить в закупку' })).toBeVisible();
    await dialog.getByTestId('supply-form-name').fill(name);
    if (urgency) await dialog.getByRole('radio', { name: urgency }).click();
    await dialog.getByTestId('supply-form-submit').click();
}

const row = (page: Page, name: string) => page.getByTestId('supplies-list').getByRole('listitem').filter({ hasText: name });

test.describe('Закупки', () => {
    let managerState: StorageState | null = null;
    let staffState: StorageState | null = null;

    test.beforeAll(async ({ browser }) => {
        managerState = await createStorageStateForEmailSeed(browser, readRequiredEnv('E2E_TEST_MANAGER_EMAIL'));
        staffState = await createStorageStateForEmailSeed(browser, readRequiredEnv('E2E_TEST_STAFF_EMAIL'));
    });

    test('руководитель и мастер собирают список, руководитель закупает и завершает с переносом', async ({ browser }) => {
        const run = Date.now().toString(36).slice(-5);
        const gloves = `Перчатки ${run}`;
        const foil = `Фольга ${run}`;
        const napkins = `Салфетки ${run}`;

        const managerContext = await browser.newContext();
        const manager = await managerContext.newPage();
        await applyStorageStateCookies(manager, managerState);
        await resetBoard(manager);

        // The owner adds an item that ran out.
        await manager.goto('/dashboard/supplies');
        await expect(manager.getByRole('heading', { name: 'Закупки', level: 1 })).toBeVisible();
        await expect(manager.getByTestId('supplies-round-status')).toHaveText('Собираем список');
        await addItem(manager, gloves, 'Закончилось');
        await expect(manager.getByTestId('supplies-notice')).toHaveText(`Добавлено: ${gloves}`);
        await expect(row(manager, gloves)).toContainText('Закончилось');
        await addItem(manager, napkins);
        await expect(row(manager, napkins)).toBeVisible();

        // The master sees it, adds another one, and answers «Тоже нужно» on a name already listed.
        const staffContext = await browser.newContext();
        const staff = await staffContext.newPage();
        await applyStorageStateCookies(staff, staffState);
        await staff.goto('/staff/supplies');
        await expect(staff.getByRole('heading', { name: 'Закупки', level: 1 })).toBeVisible();
        await expect(row(staff, gloves)).toBeVisible();
        await expect(row(staff, gloves).getByRole('button', { name: 'Тоже нужно' })).toBeVisible();
        await addItem(staff, foil, 'Заканчивается');
        await expect(row(staff, foil)).toContainText('Заканчивается');
        await expect(row(staff, foil).getByRole('button', { name: 'Удалить' })).toBeVisible();
        await addItem(staff, gloves.toLowerCase());
        const duplicate = staff.getByRole('dialog');
        await expect(duplicate).toContainText(`«${gloves}» уже в списке`);
        await duplicate.getByRole('button', { name: 'Тоже нужно' }).click();
        await expect(staff.getByTestId('supplies-notice')).toHaveText(`Отметили, что вам тоже нужно: ${gloves}`);
        await expect(row(staff, gloves)).toContainText('просили 2 человека');
        await shoot(staff, 'staff-supplies');

        // The owner starts the purchase: a checklist.
        await manager.reload();
        await expect(row(manager, gloves)).toContainText('просили 2 человека');
        await expect(row(manager, foil)).toBeVisible();
        await manager.getByTestId('supplies-start').click();
        await expect(manager.getByTestId('supplies-notice')).toHaveText('Закупка началась. Отмечайте купленное.');
        await expect(manager.getByTestId('supplies-round-status')).toHaveText('Идёт закупка');
        await expect(manager.getByRole('heading', { name: 'Список закупки' })).toBeVisible();

        // The master sees «Идёт закупка».
        await staff.reload();
        await expect(staff.getByText('Идёт закупка')).toBeVisible();

        // Marks: bought, not found, removed and back with «Отменить».
        await row(manager, gloves).getByRole('checkbox').check();
        await expect(row(manager, gloves)).toHaveAttribute('data-status', 'bought');
        await row(manager, foil).getByRole('button', { name: 'Не нашёл' }).click();
        await expect(row(manager, foil)).toHaveAttribute('data-status', 'not_found');
        await row(manager, napkins).getByRole('button', { name: 'Удалить' }).click();
        await expect(manager.getByText(`Удалено: ${napkins}`)).toBeVisible();
        await expect(manager.getByTestId('supplies-removed')).toContainText(napkins);
        await manager.getByTestId('supplies-undo').click();
        await expect(row(manager, napkins)).toHaveAttribute('data-status', 'pending');
        await row(manager, napkins).getByRole('checkbox').check();
        await expect(row(manager, napkins)).toHaveAttribute('data-status', 'bought');
        await expect(manager.getByTestId('supplies-summary')).toContainText('куплено 2 из 3');
        await shoot(manager, 'dashboard-supplies-shopping');

        // Finish: amount, the next date prefilled; the not-found item moves on.
        await manager.getByTestId('supplies-finish').click();
        const finish = manager.getByRole('dialog');
        await expect(finish.getByTestId('supplies-carry-count')).toHaveText('В следующую закупку перейдёт 1 пункт');
        await expect(finish.getByTestId('supplies-finish-date')).not.toHaveValue('');
        await finish.getByTestId('supplies-finish-amount').fill('1 250,50');
        await finish.getByTestId('supplies-finish-submit').click();
        await expect(manager.getByTestId('supplies-notice')).toHaveText('Закупка завершена. Перенесён 1 пункт');
        await expect(manager.getByTestId('supplies-round-status')).toHaveText('Собираем список');
        await expect(row(manager, foil)).toContainText('Перенесено');
        await expect(row(manager, gloves)).toHaveCount(0);

        // History: the finished purchase, then its detail.
        await manager.getByTestId('supplies-history-link').click();
        await expect(manager.getByRole('heading', { name: 'История закупок', level: 1 })).toBeVisible();
        const latest = manager.getByTestId('supplies-history-list').getByRole('link').first();
        await expect(latest).toContainText('куплено: 2');
        await expect(latest).toContainText('перенесено: 1');
        await expect(latest).toContainText('1 250,5 сом');
        await latest.click();
        await expect(manager.getByTestId('supplies-round-bought')).toContainText(gloves);
        await expect(manager.getByTestId('supplies-round-bought')).toContainText(napkins);
        await expect(manager.getByTestId('supplies-round-carried')).toContainText(foil);

        await staffContext.close();
        await managerContext.close();
    });
});

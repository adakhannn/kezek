/**
 * E2E: переключение ролей и бизнеса.
 *
 * Покрывает базовые сценарии из docs/ROLE_SWITCHING_TEST_SCENARIOS.md:
 * - куда человек попадает после входа;
 * - экран `/select-cabinet` для аккаунта с несколькими кабинетами и запоминание выбора;
 * - переключатель RoleAndBusinessSwitcher в шапке и блок «Для бизнеса» в профиле.
 *
 * Аккаунт E2E_TEST_MULTI_ROLE_EMAIL фикстуры — совладелец бизнеса (роль owner), сотрудник (карточка «E2E Мульти»)
 * и клиент.
 */

import { test, expect, type Page } from './fixtures';

import { signInWithEmailSeed } from './authHelpers';
import { expectHeaderFitsNarrowPhone } from './headerLayout';
import { readRequiredEnv, skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('role-switching.spec.ts', ['E2E_TEST_MULTI_ROLE_EMAIL', 'E2E_TEST_STAFF_EMAIL', 'E2E_TEST_CLIENT_EMAIL']);

async function signInMultiRoleUser(page: Page) {
    await signInWithEmailSeed(page, readRequiredEnv('E2E_TEST_MULTI_ROLE_EMAIL'));
}

function switcher(page: Page) {
    // The language menu stands before the account menu in the header.
    return page.locator('header button[aria-haspopup="menu"]:not([data-testid="language-trigger"])').first();
}

test.describe('Переключение ролей и бизнеса', () => {
    // «Войти» in the header has no return address: the cabinet is chosen by what the database says about the person (viewer_account).
    for (const [who, account, cabinet] of [
        ['клиент остаётся на главной', 'E2E_TEST_CLIENT_EMAIL', '/'],
        ['у мастера — его работа', 'E2E_TEST_STAFF_EMAIL', '/staff'],
        ['у совладельца, который ещё и мастер, — бизнес', 'E2E_TEST_MULTI_ROLE_EMAIL', '/dashboard'],
    ] as const) {
        test(`после входа открывается свой кабинет: ${who}`, async ({ page }) => {
            await signInWithEmailSeed(page, readRequiredEnv(account));
            await page.goto('/auth/sign-in');
            await expect(page).toHaveURL((url) => url.pathname === cabinet, { timeout: 30_000 });
        });
    }

    test('в профиле те же кабинеты, что и в меню', async ({ page }) => {
        await signInMultiRoleUser(page);
        await page.goto('/cabinet/profile');
        await expect(page.getByTestId('cabinet-for-business').getByRole('link')).toHaveText(['Бизнес', 'Работа', 'Подключить бизнес', 'Стать сотрудником']);
    });

    test('экран выбора кабинета предлагает все кабинеты и запоминает выбор', async ({ page }) => {
        await signInMultiRoleUser(page);

        await test.step('/select-cabinet показывает кабинеты аккаунта', async () => {
            await page.goto('/select-cabinet');
            await expect(page.getByRole('heading', { name: /как вы хотите зайти/i })).toBeVisible();

            const main = page.locator('main');
            await expect(main.getByRole('button', { name: 'Бизнес', exact: true })).toBeVisible();
            await expect(main.getByRole('button', { name: 'Работа', exact: true })).toBeVisible();
            await expect(main.getByRole('button', { name: 'Мои записи' })).toBeVisible();
        });

        await test.step('Выбор «Мои записи» ведёт в /cabinet и запоминается', async () => {
            await page.getByRole('checkbox').check();
            await page.locator('main').getByRole('button', { name: 'Мои записи' }).click();
            await expect(page).toHaveURL(/\/cabinet/, { timeout: 30_000 });

            const cookies = await page.context().cookies();
            expect(cookies.some((cookie) => /cabinet/i.test(cookie.name) && cookie.value.includes('cabinet'))).toBe(true);
        });
    });

    test('шапка помещается в 320 px на кыргызском после входа', async ({ page }) => {
        await signInMultiRoleUser(page);
        await expectHeaderFitsNarrowPhone(page, '/dashboard');
    });

    test('переключатель в шапке позволяет переходить между кабинетами', async ({ page }) => {
        await signInMultiRoleUser(page);
        await page.goto('/cabinet');

        await test.step('В меню перечислены кабинеты аккаунта', async () => {
            await expect(switcher(page)).toBeVisible();
            await switcher(page).click();
            const menu = page.getByRole('menu');
            await expect(menu.getByRole('menuitem', { name: 'Бизнес', exact: true })).toBeVisible();
            await expect(menu.getByRole('menuitem', { name: 'Работа', exact: true })).toBeVisible();
            await expect(menu.getByRole('menuitem', { name: 'Мои записи' })).toHaveAttribute('aria-current', 'page');
        });

        await test.step('Переход в кабинет бизнеса', async () => {
            await page.getByRole('menu').getByRole('menuitem', { name: 'Бизнес', exact: true }).click();
            await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 });
            await expect(page.getByText('E2E Салон').first()).toBeVisible();
        });

        await test.step('Переход в кабинет сотрудника', async () => {
            await switcher(page).click();
            await page.getByRole('menu').getByRole('menuitem', { name: 'Работа', exact: true }).click();
            await expect(page).toHaveURL(/\/staff/, { timeout: 30_000 });
            await expect(page.getByText('E2E Мульти').first()).toBeVisible();
        });
    });
});

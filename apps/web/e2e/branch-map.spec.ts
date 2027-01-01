/**
 * E2E: филиал с местом на карте в админке и карта заведений для клиентов (docs/MAP.md).
 *
 * Карту рисует настоящая библиотека с нашего сайта под настоящими заголовками безопасности. Кусочки города и
 * поиск адресов подменены: наружу сценарий не обращается. Без видеокарты браузеру нужен программный рисунок,
 * отсюда ключи запуска.
 */

import { test, expect, type Page } from './fixtures';

import { signInWithEmailSeed } from './authHelpers';
import { readRequiredEnv, skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('branch-map.spec.ts', ['E2E_TEST_SUPERADMIN_EMAIL', 'E2E_TEST_BUSINESS_ID']);

test.use({ launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] } });

const TILES = 'https://tiles.openfreemap.org';
const HOUSE = { address: 'Ош, проспект Абсамата Масалиева, 30', name: null, lat: 40.5407, lon: 72.8026, exact: true };

/** The town without streets: the map is there, and nobody outside is asked. */
async function standInForTown(page: Page) {
    await page.route(`${TILES}/**`, (route) => route.fulfill({
        headers: { 'access-control-allow-origin': '*' },
        ...(route.request().url().endsWith('/planet')
            ? { json: { tilejson: '3.0.0', tiles: [`${TILES}/e2e/{z}/{x}/{y}.pbf`], minzoom: 0, maxzoom: 14 } }
            : { contentType: 'application/x-protobuf', body: '' }),
    }));
}

test.describe('Админка: филиал с картой', () => {
    test.beforeEach(async ({ page }) => {
        await signInWithEmailSeed(page, readRequiredEnv('E2E_TEST_SUPERADMIN_EMAIL'));
    });

    // Other scenarios open «the branch» of this business: both here end on the page of their own branch, and it goes.
    test.afterEach(async ({ page }) => {
        const own = new URL(page.url()).pathname.match(/^\/admin(\/businesses\/[^/]+\/branches\/[0-9a-f-]{36})$/)?.[1];
        expect(own, 'the scenario ends on the page of its branch').toBeTruthy();
        expect((await page.request.post(`/admin/api${own}/delete`)).ok()).toBe(true);
    });

    async function openNewBranch(page: Page, name: string) {
        await page.goto(`/admin/businesses/${readRequiredEnv('E2E_TEST_BUSINESS_ID')}/branches/new`);
        await expect(page.getByRole('heading', { name: 'Новый филиал' })).toBeVisible();
        await page.locator('input[name="branch_name"]').fill(name);
        // No place is marked yet: there are no coordinates to show.
        await expect(page.getByText(/Координаты:/)).toHaveCount(0);
    }

    async function saveAndOpenAgain(page: Page, name: string) {
        const bizId = readRequiredEnv('E2E_TEST_BUSINESS_ID');
        const submit = page.getByRole('button', { name: 'Создать филиал' });
        await expect(submit).toBeEnabled();
        await submit.click();
        await expect(page).toHaveURL(new RegExp(`/admin/businesses/${bizId}/branches$`), { timeout: 30_000 });
        await expect(page.getByRole('heading', { name: /Филиалы/ }).first()).toBeVisible();

        const edit = page.getByRole('link', { name: 'Редактировать' });
        const card = page.locator('div', { hasText: name }).filter({ has: edit }).last();
        await card.getByRole('link', { name: 'Редактировать' }).click();
        await expect(page).toHaveURL(new RegExp(`/admin/businesses/${bizId}/branches/[0-9a-f-]{36}`), { timeout: 30_000 });
        await expect(page.getByRole('heading', { name: 'Редактировать филиал' })).toBeVisible();
        await expect(page.locator('input[name="branch_name"]')).toHaveValue(name);
    }

    test('адрес найден на карте, вход поправлен нажатием, место сохранилось', async ({ page }) => {
        const name = `E2E филиал ${Date.now()}`;
        await standInForTown(page);
        await page.route('**/api/map/places?**', (route) => route.fulfill({ json: { ok: true, data: { places: [HOUSE] } } }));
        await openNewBranch(page, name);

        await test.step('Найти дом по адресу', async () => {
            await expect(page.getByRole('button', { name: 'Приблизить карту' })).toBeVisible();
            await page.locator('input[name="branch_address"]').fill('Масалиева, 30, вход со двора');
            await page.getByRole('button', { name: 'Найти на карте' }).click();
            await expect(page.getByText(`Нашли: ${HOUSE.address}.`, { exact: false })).toBeVisible();
            await expect(page.getByText('Координаты: 40.540700, 72.802600')).toBeVisible();
            await expect(page.getByRole('img', { name: 'Место филиала' })).toBeVisible();
        });

        await test.step('Передвинуть метку нажатием на карту; адрес остаётся, как его написали', async () => {
            const canvas = page.locator('.maplibregl-canvas');
            const box = (await canvas.boundingBox())!;
            // The map flies to the house: the mark stands in its middle only when it has come. A press on the way is a press on another part of the town.
            const pin = page.getByRole('img', { name: 'Место филиала' });
            await expect(async () => {
                const at = (await pin.boundingBox())!;
                expect(Math.abs(at.x + at.width / 2 - (box.x + box.width / 2))).toBeLessThan(2);
                expect(Math.abs(at.y + at.height - (box.y + box.height / 2))).toBeLessThan(2);
            }).toPass({ timeout: 20_000 });
            await canvas.click({ position: { x: box.width / 2 - 70, y: box.height / 2 + 60 } });
            await expect(page.getByText('Координаты: 40.540700, 72.802600')).toHaveCount(0);
            await expect(page.getByText(/Координаты: 40\.540\d+, 72\.802\d+/)).toBeVisible();
            await expect(page.locator('input[name="branch_address"]')).toHaveValue('Масалиева, 30, вход со двора');
        });

        const marked = await page.getByText(/Координаты:/).innerText();
        await saveAndOpenAgain(page, name);
        await expect(page.locator('input[name="branch_address"]')).toHaveValue('Масалиева, 30, вход со двора');
        await expect(page.getByText(marked)).toBeVisible();
        await expect(page.getByRole('img', { name: 'Место филиала' })).toBeVisible();
    });

    test('без карты филиал сохраняется с адресом, написанным руками', async ({ page }) => {
        const name = `E2E филиал без карты ${Date.now()}`;
        await page.route(`${TILES}/**`, (route) => route.abort());
        await openNewBranch(page, name);
        await expect(page.getByText('Карта временно недоступна. Введите адрес филиала вручную.')).toBeVisible();
        await expect(page.getByRole('button', { name: 'Найти на карте' })).toBeDisabled();
        await page.locator('input[name="branch_address"]').fill('Бишкек, пр. Чуй, 100');
        await saveAndOpenAgain(page, name);
        await expect(page.locator('input[name="branch_address"]')).toHaveValue('Бишкек, пр. Чуй, 100');
        await expect(page.getByText(/Координаты:/)).toHaveCount(0);
    });
});

test('карта заведений: метка открывает карточку с записью', async ({ page }) => {
    const branch = {
        id: 'b0000001-0000-4000-8000-000000000001', businessId: 'a0000001-0000-4000-8000-000000000001', businessName: 'Айнура', businessSlug: 'ainura-e2e',
        branchName: 'Центр', address: 'Ош, улица Навои, 5', lat: 40.5283, lon: 72.7975, categoryId: null, categoryName: null, reviewAvg: 4.8, reviewCount: 37,
    };
    await standInForTown(page);
    await page.route('**/api/branches/map**', (route) => route.fulfill({ json: { ok: true, data: [branch] } }));
    await page.goto('/map');
    await page.getByTestId('map-pin').click();
    const book = page.getByRole('link', { name: /Записаться/ });
    await expect(book).toBeVisible();
    await expect(book).toHaveAttribute('href', new RegExp(`/b/${branch.businessSlug}\\?.*branch=${branch.id}`));
});

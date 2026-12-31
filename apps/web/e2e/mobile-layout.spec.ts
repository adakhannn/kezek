import { type Page } from '@playwright/test';

import { signInWithEmailSeed } from './authHelpers';
import { test, expect } from './fixtures';
import { readRequiredEnv, skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('mobile-layout.spec.ts', ['E2E_TEST_MANAGER_EMAIL', 'E2E_TEST_STAFF_EMAIL', 'E2E_TEST_STAFF_ID', 'E2E_TEST_BUSINESS_SLUG']);

const WIDTH = 320;
const LONG_NAME = ' Курманжан Датка көчөсүндөгү борбордук филиал, экинчи кабат';

/**
 * The narrowest phone in Kyrgyz, the longest language. The page must not scroll sideways even when a
 * list holds a long branch or service name, and the last footer link must stay above the bottom bar.
 */
async function expectPageFitsPhone(page: Page, path: string): Promise<void> {
    await page.goto(`${path}${path.includes('?') ? '&' : '?'}lang=ky`);
    await expect(page.locator('[data-workspace-bar]')).toBeVisible();
    await expect(page.locator('main, [data-cabinet]').first()).toBeVisible();
    await page.waitForLoadState('networkidle');

    const sideways = await page.evaluate((longName) => {
        for (const option of document.querySelectorAll('option')) option.textContent += longName;
        return document.documentElement.scrollWidth;
    }, LONG_NAME);
    expect(sideways, `${path} scrolls sideways`).toBeLessThanOrEqual(WIDTH);

    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const bar = await page.locator('[data-workspace-bar]').boundingBox();
    const lastLink = await page.locator('footer a').last().boundingBox();
    expect(bar && lastLink).toBeTruthy();
    expect(lastLink!.y + lastLink!.height, `${path}: the footer is under the bottom bar`).toBeLessThanOrEqual(bar!.y);
}

test.describe('Phone layout of the cabinets', () => {
    test.use({ viewport: { width: WIDTH, height: 640 } });

    test('the owner pages fit a 320 px phone', async ({ page }) => {
        test.setTimeout(240_000);
        const staffId = readRequiredEnv('E2E_TEST_STAFF_ID');
        await signInWithEmailSeed(page, readRequiredEnv('E2E_TEST_MANAGER_EMAIL'));

        for (const path of [
            '/dashboard',
            '/dashboard/analytics',
            '/dashboard/bookings',
            '/dashboard/clients',
            '/dashboard/staff',
            '/dashboard/schedule',
            `/dashboard/staff/${staffId}/schedule`,
            `/dashboard/staff/${staffId}/finance`,
            '/dashboard/services',
            '/dashboard/branches',
            '/dashboard/finance',
            '/dashboard/visit-packages',
        ]) {
            await test.step(path, () => expectPageFitsPhone(page, path));
        }
    });

    test('the master pages fit a 320 px phone', async ({ page }) => {
        test.setTimeout(120_000);
        await signInWithEmailSeed(page, readRequiredEnv('E2E_TEST_STAFF_EMAIL'));

        for (const path of ['/staff', '/staff/bookings', '/staff/schedule', '/staff/finance']) {
            await test.step(path, () => expectPageFitsPhone(page, path));
        }
    });
});

test.describe('The page of a place on a phone', () => {
    test.use({ viewport: { width: 375, height: 812 } });

    test('the services stay under the finger when the free time comes', async ({ context }) => {
        // A page of its own: `goto` of the fixture waits until nothing is asked any more, and here the answer is held back.
        const page = await context.newPage();
        const services = page.getByTestId('services-section');
        const top = async () => Math.round((await services.boundingBox())!.y);

        // The day as it is, and the same day with nothing left: the page cannot know which of them is coming.
        for (const full of [false, true]) {
            let answer = () => {};
            const held = new Promise<void>((resolve) => { answer = resolve; });
            await page.route('**/api/public/availability**', async (route) => {
                const response = await route.fetch();
                const body = await response.json() as { data: { businesses: { branches: { freeCount: number }[] }[] } };
                if (full) for (const branch of body.data.businesses[0].branches) branch.freeCount = 0;
                await held;
                await route.fulfill({ response, json: body });
            });

            await page.goto(`/b/${readRequiredEnv('E2E_TEST_BUSINESS_SLUG')}?d=tomorrow`);
            await expect(page.getByTestId('availability-panel-loading')).toBeVisible({ timeout: 30_000 });
            await expect(services).toBeVisible();
            await page.evaluate(() => document.fonts.ready);
            const waiting = await top();

            answer();
            await expect(page.getByTestId(full ? 'availability-panel-none' : 'availability-text')).toBeVisible({ timeout: 30_000 });
            expect(await top(), full ? 'nothing left' : 'free time').toBe(waiting);
            await page.unroute('**/api/public/availability**');
        }
    });
});

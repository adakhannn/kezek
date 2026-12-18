import { type Page } from '@playwright/test';

import { signInWithEmailSeed } from './authHelpers';
import { test, expect } from './fixtures';
import { readRequiredEnv, skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('mobile-layout.spec.ts', ['E2E_TEST_MANAGER_EMAIL', 'E2E_TEST_STAFF_EMAIL', 'E2E_TEST_STAFF_ID']);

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

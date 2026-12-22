/**
 * E2E: «Избранное» (favorites CONTRACT §5A, §7) on the website.
 * - signed out, the salon page heart leads to sign-in that comes back with ?fav=<branch>;
 * - back with a session, the page adds the branch («Добавлено в избранное») and drops fav from the address;
 * - the cabinet list shows it with «Записаться»; the heart there removes it.
 *
 * Runs only against a local stack whose web server has FAVORITES_ENABLED=true and the favorites migration
 * applied (set it in the runner env: the webServer inherits it). Never against production.
 */

import { test, expect, type Page } from './fixtures';

import { signInWithEmailSeed } from './authHelpers';
import { readRequiredEnv, skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('favorites.spec.ts', ['E2E_TEST_BUSINESS_SLUG', 'E2E_TEST_BRANCH_ID', 'E2E_TEST_CLIENT_EMAIL']);
// eslint-disable-next-line playwright/no-skipped-test
test.skip(process.env.FAVORITES_ENABLED !== 'true', 'favorites.spec.ts needs FAVORITES_ENABLED=true (local stack only)');

/** The salon heart: one active branch toggles at once; several open the picker, where this branch is ticked. */
async function tapSalonHeart(page: Page, branchId: string) {
    await page.getByTestId('business-favorite').click();
    const picker = page.getByTestId('favorite-branch-picker');
    if (await picker.isVisible().catch(() => false)) await picker.getByTestId(`favorite-branch-${branchId}`).click();
}

test.describe('Избранное', () => {
    test('signed out → sign-in with the intent → added after sign-in → listed in the cabinet → removed', async ({ page }) => {
        const slug = readRequiredEnv('E2E_TEST_BUSINESS_SLUG');
        const branchId = readRequiredEnv('E2E_TEST_BRANCH_ID');
        const salonPath = `/b/${slug}?branch=${branchId}`;

        await page.goto(salonPath);
        await expect(page.getByTestId('business-favorite')).toBeVisible({ timeout: 20_000 });
        await tapSalonHeart(page, branchId);
        await expect(page).toHaveURL(/\/auth\/sign-in\?redirect=/);
        const redirect = new URL(page.url()).searchParams.get('redirect') ?? '';
        expect(redirect).toContain(`fav=${branchId}`);

        await signInWithEmailSeed(page, readRequiredEnv('E2E_TEST_CLIENT_EMAIL'));
        // A run left the branch saved: start from «not a favorite» (DELETE is idempotent).
        expect((await page.request.delete(`/api/me/favorites/${branchId}`)).ok()).toBe(true);
        // The result, not the toast: it lives 5 seconds and page.goto may report later than that (jest covers it).
        await page.goto(redirect);
        await expect(page.getByTestId('business-favorite')).toHaveAttribute('aria-pressed', 'true', { timeout: 20_000 });
        await expect(page).not.toHaveURL(/fav=/);

        await page.goto('/cabinet/favorites');
        const row = page.getByTestId('favorite-row').filter({ hasText: 'E2E Салон' }).first();
        await expect(row).toBeVisible({ timeout: 20_000 });
        await expect(row.getByTestId('favorite-book')).toHaveAttribute('href', new RegExp(`/b/${slug}/booking\\?branch=${branchId}`));
        await row.getByTestId('favorite-remove').click();
        await expect(page.getByTestId('favorite-row').filter({ hasText: 'E2E Салон' })).toHaveCount(0);
        // The row leaves at once, the DELETE follows.
        await expect.poll(async () => {
            const ids = await (await page.request.get('/api/me/favorites/ids')).json() as { data?: { branchIds: string[] } };
            return ids.data?.branchIds ?? [branchId];
        }).not.toContain(branchId);
    });
});

import { expect, test } from '@playwright/test';

import { expectHeaderFitsNarrowPhone } from './headerLayout';

test.describe('Public smoke pages', () => {
    test('business application entry renders without privileged server configuration', async ({ page }) => {
        const consoleErrors: string[] = [];
        page.on('console', (message) => {
            if (message.type() === 'error') consoleErrors.push(message.text());
        });

        const response = await page.goto('/business/apply');

        expect(response?.status()).toBe(200);
        await expect(page).toHaveURL(/\/business\/apply$/);
        await expect(page.locator('h1').first()).toBeVisible();
        await expect(page.locator('a[href^="/auth/sign-in"]').first()).toBeVisible();
        await expect(page.getByText('SUPABASE_SERVICE_ROLE_KEY')).toHaveCount(0);
        expect(consoleErrors).toEqual([]);
    });

    test('the header fits a 320 px phone in Kyrgyz, signed out', async ({ page }) => {
        await expectHeaderFitsNarrowPhone(page, '/terms');
    });

    test('sign-in page renders the social sign-in options', async ({ page }) => {
        await page.goto('/auth/sign-in');

        await expect(page).toHaveURL(/\/auth\/sign-in$/);
        await expect(page.locator('h1').first()).toBeVisible();
        // Sign-in is social-only (Google, Yandex, Telegram); there is no email form.
        await expect(page.getByRole('button', { name: /google/i })).toBeVisible();
        // WhatsApp stays hidden until its codes are delivered (NEXT_PUBLIC_WHATSAPP_SIGN_IN).
        await expect(page.locator('a[href^="/auth/whatsapp"]')).toHaveCount(0);
    });

    test('terms page renders core legal content', async ({ page }) => {
        await page.goto('/terms');

        await expect(page).toHaveURL(/\/terms$/);
        await expect(page.locator('h1').first()).toBeVisible();
        await expect(page.locator('section').first()).toBeVisible();
        await expect(page.locator('a[href="/"]').first()).toBeVisible();
    });

    test('privacy page renders core privacy content', async ({ page }) => {
        await page.goto('/privacy');

        await expect(page).toHaveURL(/\/privacy$/);
        await expect(page.locator('h1').first()).toBeVisible();
        await expect(page.locator('section').first()).toBeVisible();
        await expect(page.locator('a[href="/"]').first()).toBeVisible();
    });
});

/**
 * E2E: «Напоминания о повторном визите» (return reminders CONTRACT §5B, §7) on the website.
 * - the owner sees the settings card, changes the default term and puts it back;
 * - the service block of the seeded «Стрижка» saves «Через N дней» and goes back to «Как у бизнеса»;
 * - an unknown /rr link reads «Ссылка больше не действует»; with E2E_RETURN_REMINDER_TOKEN (a token the
 *   local seed issued for a paid visit) the page offers «Записаться» and «Больше не напоминать».
 *
 * Runs only against a local stack whose web server has RETURN_REMINDERS_ENABLED=true and the return
 * reminder migrations applied. Never against production. The opt-out step is not run: it would change the
 * seeded client's settings for later runs.
 */

import { test, expect } from './fixtures';

import { signInWithEmailSeed } from './authHelpers';
import { readRequiredEnv, skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('return-reminders.spec.ts', ['E2E_TEST_MANAGER_EMAIL']);
// eslint-disable-next-line playwright/no-skipped-test
test.skip(process.env.RETURN_REMINDERS_ENABLED !== 'true', 'return-reminders.spec.ts needs RETURN_REMINDERS_ENABLED=true (local stack only)');

/** «Стрижка» of the seeded salon (scripts/e2e-seed.mjs). */
const SERVICE_HAIRCUT = 'e2e00000-0000-4000-8000-000000000021';

test.describe('Напоминания о повторном визите', () => {
    test('owner: default term and the service field', async ({ page }) => {
        await signInWithEmailSeed(page, readRequiredEnv('E2E_TEST_MANAGER_EMAIL'));
        const before = await (await page.request.get('/api/dashboard/return-reminders')).json() as { data?: { settings: { enabled: boolean; defaultDays: number | null } } };
        expect(before.data, 'the settings route answers (flag on, migrations applied?)').toBeTruthy();
        const settings = before.data?.settings;

        await page.goto('/dashboard/settings');
        const card = page.getByTestId('return-reminder-settings');
        await expect(card).toBeVisible({ timeout: 20_000 });
        await expect(card.getByTestId('return-reminders-stats')).toContainText('За 30 дней');
        if (!settings?.enabled) await card.getByTestId('return-reminders-enabled').check();
        await card.getByTestId('return-reminders-default-days').fill('45');
        await card.getByTestId('return-reminders-save-days').click();
        await expect(card.getByText('Сохранено')).toBeVisible();
        await expect.poll(async () => ((await (await page.request.get('/api/dashboard/return-reminders')).json()) as { data: { settings: { defaultDays: number | null } } }).data.settings.defaultDays).toBe(45);

        await page.goto(`/dashboard/services/${SERVICE_HAIRCUT}`);
        const block = page.getByTestId('service-return-reminder');
        await expect(block).toBeVisible({ timeout: 20_000 });
        await expect(block).toContainText('Как у бизнеса (45 дн.)');
        await block.getByTestId('service-return-reminder-days').check();
        await block.getByTestId('service-return-reminder-days-input').fill('21');
        await block.getByTestId('service-return-reminder-save').click();
        await expect(block.getByText('Сохранено')).toBeVisible();
        await block.getByTestId('service-return-reminder-business').check();
        await block.getByTestId('service-return-reminder-save').click();
        await expect(block.getByTestId('service-return-reminder-save')).toBeDisabled();

        // Put the business back as it was.
        await page.request.put('/api/dashboard/return-reminders', { data: { enabled: settings?.enabled ?? true, defaultDays: settings?.defaultDays ?? 30 } });
    });

    test('an unknown link reads «Ссылка больше не действует»', async ({ page }) => {
        await page.goto(`/rr/${'x'.repeat(43)}`);
        await expect(page.getByTestId('return-reminder-invalid')).toContainText('Ссылка больше не действует', { timeout: 20_000 });
    });

    test('a seeded link: the sentence, «Записаться» and the opt-out block', async ({ page }) => {
        const token = process.env.E2E_RETURN_REMINDER_TOKEN;
        // eslint-disable-next-line playwright/no-skipped-test
        test.skip(!token, 'needs E2E_RETURN_REMINDER_TOKEN issued by the local seed');
        await page.goto(`/rr/${token}?stop=1`);
        await expect(page.getByTestId('return-reminder-text')).toContainText('Записаться снова?', { timeout: 20_000 });
        await expect(page.getByTestId('return-reminder-book')).toHaveAttribute('href', /^\/b\//);
        await expect(page.getByTestId('return-reminder-stop')).toHaveAttribute('data-highlighted', 'true');
    });
});

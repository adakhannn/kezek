/**
 * The pictures of «Для бизнеса» (/business): four phone screens of a made-up salon in the three languages, written to
 * public/for-business/<language>/*.webp. Not a check: it runs only when asked, after one of these screens has changed.
 *   FOR_BUSINESS_SHOTS=1 node node_modules/@playwright/test/cli.js test e2e/for-business-shots.spec.ts --workers=1
 */
import path from 'node:path';

import { expect, test } from './fixtures';
import { businessDate, pickStripDay } from './flows';
import { connect, createSalon, CUT, LOCALES, phone, picture, removeSalons } from './sampleSalon';
import { skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('for-business-shots.spec.ts', ['FOR_BUSINESS_SHOTS', 'E2E_TEST_PASSWORD', 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']);

test.describe.configure({ mode: 'serial', timeout: 600_000 });

/** The height of a picture in CSS pixels: SHOT in app/business/page.tsx. */
const HEIGHT = 660;
const OUT = path.join(__dirname, '..', 'public', 'for-business');

test('снимки для страницы «Для бизнеса»', async ({ browser }) => {
    const admin = connect();
    const blank = await browser.newContext();
    const converter = await blank.newPage();
    try {
        await removeSalons(admin);
        for (const locale of LOCALES) {
            const salon = await createSalon(admin, locale);
            const file = (name: string) => path.join(OUT, locale, `${name}.webp`);

            const guest = await phone(browser, locale);
            await guest.open(`/b/${salon.slug}`);
            const row = guest.page.getByTestId('services-section').getByRole('checkbox', { name: CUT[locale] });
            await row.click();
            await expect(row).toHaveAttribute('aria-checked', 'true');
            await guest.page.getByTestId('choose-time').click();
            const chip = guest.page.getByTestId('choice-chips').locator('[data-chip="master"]');
            await chip.click();
            await guest.page.getByTestId('master-card').filter({ hasText: salon.master }).click();
            await pickStripDay(guest.page, businessDate(1));
            await expect(guest.page.getByTestId('time-slot').first()).toBeVisible();
            await picture(guest.page, converter, guest.page.locator('body'), file('time'), HEIGHT);
            await guest.context.close();

            const owner = await phone(browser, locale, salon.email);
            await owner.open('/dashboard/bookings');
            await owner.page.locator('input[type="date"]').fill(salon.day);
            await expect(owner.page.getByTestId('calendar-booking')).toHaveCount(9);
            await picture(owner.page, converter, owner.page.getByTestId('calendar-master').first(), file('day'), HEIGHT);

            await owner.open('/dashboard/clients');
            await owner.page.getByTestId('client-row').filter({ hasText: salon.star }).click();
            await expect(owner.page.getByTestId('client-card')).toBeVisible();
            await picture(owner.page, converter, owner.page.getByRole('dialog'), file('client'), HEIGHT);

            await owner.open(`/dashboard/staff/${salon.aigul}/finance`);
            // A shift with clients opens on them; the sums are on the first tab.
            await owner.page.getByTestId('finance-tabs').getByRole('button').first().click();
            await expect(owner.page.getByRole('main')).toContainText(locale === 'en' ? '2,220' : '2 220');
            await picture(owner.page, converter, owner.page.getByTestId('finance-tabs'), file('shift'), HEIGHT, true);
            await owner.context.close();
        }
    } finally {
        await blank.close();
        await removeSalons(admin);
    }
});

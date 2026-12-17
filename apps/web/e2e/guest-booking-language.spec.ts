/**
 * E2E: запись гостя помнит язык страницы (B-005): bookings.client_locale = 'ky' | 'ru'.
 * Язык берётся со страницы, а не из cookie: пока язык не выбирали, cookie нет и страница идёт за браузером.
 */
import { createClient } from '@supabase/supabase-js';

import { bookingKy } from '../src/app/_components/i18n/dictionaries/booking.ky';

import { expect, test } from './fixtures';
import { businessDate, completeGuestBooking, expectBookingCreated, reviewBooking, submitBooking, walkPublicBookingToSlots, type BookingTexts } from './flows';
import { readRequiredEnv, skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('guest-booking-language.spec.ts', ['E2E_TEST_BUSINESS_SLUG', 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']);

const KYRGYZ_TEXTS: BookingTexts = {
    time: bookingKy['booking.step.time'],
    review: bookingKy['booking.step.review'],
    guest: bookingKy['booking.authChoice.guestButton'],
    name: bookingKy['booking.guest.name'],
    phone: bookingKy['booking.guest.phone'],
    book: bookingKy['booking.guest.book'],
    created: bookingKy['booking.success.title'],
};

const CASES: { title: string; browser: string; chosen?: string; texts?: BookingTexts; kept: string; phone: string }[] = [
    { title: 'кыргызский язык браузера', browser: 'ky-KG', texts: KYRGYZ_TEXTS, kept: 'ky', phone: '+996555000011' },
    { title: 'кыргызский выбран на сайте, браузер на русском', browser: 'ru-RU', chosen: 'ky', texts: KYRGYZ_TEXTS, kept: 'ky', phone: '+996555000012' },
    { title: 'русский язык браузера', browser: 'ru-RU', kept: 'ru', phone: '+996555000013' },
];

for (const { title, browser, chosen, texts, kept, phone } of CASES) {
    test.describe(title, () => {
        test.use({ locale: browser });

        test(`гость записывается, в записи остаётся «${kept}»`, async ({ page, baseURL }) => {
            if (chosen) await page.context().addCookies([{ name: 'kezek_lang', value: chosen, url: baseURL! }]);
            const slot = await walkPublicBookingToSlots(page, { slug: readRequiredEnv('E2E_TEST_BUSINESS_SLUG'), day: businessDate(2) }, texts);
            await reviewBooking(page, slot, texts);
            await submitBooking(page);
            await completeGuestBooking(page, 'E2E Язык гостя', phone, texts);
            const id = await expectBookingCreated(page, texts);

            const admin = createClient(process.env.E2E_SUPABASE_AUTH_URL || readRequiredEnv('NEXT_PUBLIC_SUPABASE_URL'),
                readRequiredEnv('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
            const { data, error } = await admin.from('bookings').select('source, client_id, client_locale').eq('id', id).single();
            expect(error).toBeNull();
            expect(data).toEqual({ source: 'guest', client_id: null, client_locale: kept });
        });
    });
}

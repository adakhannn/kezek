/**
 * E2E тест: Полный цикл бронирования
 * Сценарий (D1): филиал → услуги → мастер → время → проверка → «Вы записаны» на странице брони.
 */

import { test, expect } from './fixtures';

import { signInWithEmailSeed } from './authHelpers';
import { businessDate, completeGuestBooking, expectBookingCreated, expectBookingStep, reviewBooking, submitBooking, walkPublicBookingToSlots } from './flows';
import { clearClientBookings, SEEDED_CLIENT, serviceClient } from './ownSalon';
import { readRequiredEnv, skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('booking-flow.spec.ts', ['E2E_TEST_BUSINESS_SLUG', 'E2E_TEST_BUSINESS_ID', 'E2E_TEST_BRANCH_ID', 'E2E_TEST_STAFF_ID', 'E2E_TEST_CLIENT_EMAIL', 'SUPABASE_SERVICE_ROLE_KEY']);

/** The client's confirmed visit tomorrow at 12:00 (fixed id in scripts/e2e-seed.mjs). */
const CLIENT_FUTURE_BOOKING_ID = 'e2e00000-0000-4000-8000-000000000054';
/** «Стрижка» of the seed. */
const HAIRCUT_ID = 'e2e00000-0000-4000-8000-000000000021';

test.describe('Полный цикл бронирования', () => {
    test.beforeEach(clearClientBookings);

    test('на странице салона выбирают услугу и переходят ко времени', async ({ page }) => {
        const slug = readRequiredEnv('E2E_TEST_BUSINESS_SLUG');
        // branch-map.spec adds branches to this business: open the fixture branch, as a home row link does.
        await page.goto(`/b/${slug}?branch=${readRequiredEnv('E2E_TEST_BRANCH_ID')}`);

        await expect(page.getByRole('heading', { name: 'E2E Салон' }).first()).toBeVisible();
        await expect(page.getByTestId('services-section')).toContainText('Стрижка');

        // Direction C: services are ticked on the salon page; «Выбрать время» opens the flow at «Время».
        const row = page.getByRole('checkbox', { name: /^Стрижка/ });
        await expect(async () => {
            if ((await row.getAttribute('aria-checked')) !== 'true') await row.click();
            await expect(row).toHaveAttribute('aria-checked', 'true', { timeout: 2_000 });
        }).toPass({ timeout: 20_000 });
        await expect(page.getByTestId('choose-time-desktop')).toBeVisible();
        await page.getByTestId('choose-time-desktop').click();
        await expect(page).toHaveURL(new RegExp(`/b/${slug}/booking\\?(.+&)?branch=.+&service=`), { timeout: 30_000 });
        await expect(page.getByTestId('booking-step-title')).toHaveText('Время', { timeout: 30_000 });
        await expect(page.getByTestId('booking-context')).toContainText('E2E Филиал Центр');
    });

    test('должен пройти полный цикл бронирования (вошедший клиент)', async ({ page }) => {
        await signInWithEmailSeed(page, readRequiredEnv('E2E_TEST_CLIENT_EMAIL'));
        const slot = await walkPublicBookingToSlots(page, {
            slug: readRequiredEnv('E2E_TEST_BUSINESS_SLUG'),
            day: businessDate(1),
        });
        await reviewBooking(page, slot);
        // The review is the only confirmation: no dialog before the booking is created.
        await expect(page.getByTestId('review-service')).toContainText('Стрижка');
        await expect(page.getByTestId('review-master')).toContainText('E2E Мастер');
        await submitBooking(page);
        await expect(page.getByRole('dialog')).toHaveCount(0);

        await expectBookingCreated(page);
        await expect(page.locator('body')).toContainText('Стрижка');
        await expect(page.locator('body')).toContainText('E2E Мастер');
    });

    test('у аккаунта нет телефона: номер спрашивают до записи и сохраняют в профиле', async ({ page }) => {
        const admin = serviceClient();
        const setPhone = async (phone: string | null) => {
            const { error } = await admin.from('profiles').update({ phone }).eq('id', SEEDED_CLIENT.id);
            if (error) throw new Error(`E2E profiles: ${error.message}`);
        };
        await signInWithEmailSeed(page, readRequiredEnv('E2E_TEST_CLIENT_EMAIL'));
        await setPhone(null);
        try {
            const slot = await walkPublicBookingToSlots(page, { slug: readRequiredEnv('E2E_TEST_BUSINESS_SLUG'), day: businessDate(4) });
            await reviewBooking(page, slot);
            await submitBooking(page);
            await expect(page.getByText('Укажите номер телефона: по нему с вами свяжутся')).toBeVisible();
            await expectBookingStep(page, 'Проверка');

            await page.getByTestId('booking-client-phone').fill('555 123 456');
            await submitBooking(page);
            const id = await expectBookingCreated(page);
            expect((await admin.from('bookings').select('client_phone').eq('id', id).single()).data).toEqual({ client_phone: '+996555123456' });
            expect((await admin.from('profiles').select('phone').eq('id', SEEDED_CLIENT.id).single()).data).toEqual({ phone: '+996555123456' });
        } finally {
            await setPhone(SEEDED_CLIENT.phone);
        }
    });

    test('пять записей впереди: шестую сайт не делает и говорит почему, а отменили одну — проходит', async ({ page }) => {
        const admin = serviceClient();
        const visits: string[] = [];
        for (const day of [8, 9, 10, 11, 12]) {
            const { data, error } = await admin.rpc('create_confirmed_booking', {
                p_request_id: crypto.randomUUID(),
                p_payload: {
                    biz_id: readRequiredEnv('E2E_TEST_BUSINESS_ID'), branch_id: readRequiredEnv('E2E_TEST_BRANCH_ID'), service_id: HAIRCUT_ID,
                    staff_id: readRequiredEnv('E2E_TEST_STAFF_ID'), start_at: `${businessDate(day)}T09:00:00+06:00`,
                },
                p_guest_secret: null,
                p_actor_id: SEEDED_CLIENT.id,
            });
            if (error) throw new Error(`E2E booking: ${error.message}`);
            visits.push((data as { booking_id: string }).booking_id);
        }

        await signInWithEmailSeed(page, readRequiredEnv('E2E_TEST_CLIENT_EMAIL'));
        const slot = await walkPublicBookingToSlots(page, { slug: readRequiredEnv('E2E_TEST_BUSINESS_SLUG'), day: businessDate(5) });
        await reviewBooking(page, slot);
        await submitBooking(page);
        await expect(page.getByText('У вас уже 5 записей сюда.', { exact: false }).first()).toContainText('Отмените лишнюю или позвоните, и вас запишут.');
        // Nothing is booked, and the choice is kept for another try.
        await expect(page).not.toHaveURL(/\/booking\/[0-9a-f-]{36}/);
        await expectBookingStep(page, 'Проверка');

        const { error } = await admin.from('bookings').update({ status: 'cancelled' }).eq('id', visits[4]);
        expect(error).toBeNull();
        await submitBooking(page);
        await expectBookingCreated(page);
    });

    test('должен пройти полный цикл бронирования с гостем (без регистрации)', async ({ page }) => {
        const slot = await walkPublicBookingToSlots(page, {
            slug: readRequiredEnv('E2E_TEST_BUSINESS_SLUG'),
            day: businessDate(1),
        });
        await reviewBooking(page, slot);
        await submitBooking(page);

        await completeGuestBooking(page, 'Гость E2E', '+996555000001');

        await expectBookingCreated(page);
        await expect(page.locator('body')).toContainText('Стрижка');
    });

    test('комплекс услуг: выбор нескольких услуг → слот → гостевой визит → успех', async ({ page }) => {
        const slot = await walkPublicBookingToSlots(page, {
            slug: readRequiredEnv('E2E_TEST_BUSINESS_SLUG'),
            day: businessDate(1),
            services: ['Стрижка', 'Укладка'],
        });
        await reviewBooking(page, slot);
        // Two services are booked as one visit of their total length.
        const services = page.getByTestId('review-service');
        await expect(services).toContainText('Стрижка');
        await expect(services).toContainText('Укладка');
        await expect(services).toContainText('60 мин');
        await submitBooking(page);

        await completeGuestBooking(page, 'E2E Комплекс Услуг', '+996555000002');

        await expectBookingCreated(page);
        // The receipt keeps both services and the visit's total length.
        const booked = page.getByTestId('booking-details-services');
        await expect(booked).toContainText('Стрижка, Укладка');
        await expect(booked).toContainText('60 мин');
    });

    test('комплекс услуг: бронь вошедшего клиента отображается в кабинете', async ({ page }) => {
        await signInWithEmailSeed(page, readRequiredEnv('E2E_TEST_CLIENT_EMAIL'));
        const slot = await walkPublicBookingToSlots(page, {
            slug: readRequiredEnv('E2E_TEST_BUSINESS_SLUG'),
            day: businessDate(2),
            services: ['Стрижка', 'Укладка'],
        });
        await reviewBooking(page, slot);
        await submitBooking(page);
        const bookingId = await expectBookingCreated(page);

        await page.goto('/cabinet');
        const card = page.locator(`a[href*="${bookingId}"]`).first();
        await expect(card).toBeVisible({ timeout: 15_000 });
    });

    test('перенос записи: лента дней со счётчиками и время, «Не переносить» ничего не меняет', async ({ page }) => {
        await signInWithEmailSeed(page, readRequiredEnv('E2E_TEST_CLIENT_EMAIL'));
        await page.goto(`/booking/${CLIENT_FUTURE_BOOKING_ID}`);
        await expect(page.getByTestId('booking-hero-time')).toBeVisible({ timeout: 15_000 });

        await page.getByRole('button', { name: 'Перенести запись' }).click();
        const sheet = page.getByRole('dialog', { name: 'Перенести запись' });
        await expect(sheet).toBeVisible();
        await expect(sheet.getByRole('radiogroup', { name: 'Выберите день' })).toBeVisible();
        // The sheet opens on the visit's day (tomorrow) when package S says it has free time.
        await expect(sheet.locator(`[data-day="${businessDate(1)}"]`)).toHaveAttribute('aria-checked', 'true', { timeout: 15_000 });
        await expect(sheet.getByTestId('reschedule-day-heading')).toBeVisible();
        // Times of the master (the fixture works 08:00–22:00) in Утро / День / Вечер rows, with the live count.
        await expect(sheet.getByTestId('time-slot').first()).toBeVisible({ timeout: 15_000 });
        await expect(sheet.getByTestId('reschedule-day-count')).toHaveText(/\d+ вариант(а|ов)?/);
        await expect(sheet.getByTestId('reschedule-confirm')).toBeDisabled();

        await sheet.getByRole('button', { name: 'Не переносить' }).click();
        await expect(sheet).toHaveCount(0);
        await expect(page.getByTestId('booking-hero-time')).toHaveText('12:00–12:30');
    });
});

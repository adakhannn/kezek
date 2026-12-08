/**
 * E2E тест: Полный цикл бронирования
 * Сценарий (D1): филиал → услуги → мастер → время → проверка → «Вы записаны» на странице брони.
 */

import { test, expect } from './fixtures';

import { signInWithEmailSeed } from './authHelpers';
import { businessDate, completeGuestBooking, expectBookingCreated, reviewBooking, submitBooking, walkPublicBookingToSlots } from './flows';
import { readRequiredEnv, skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('booking-flow.spec.ts', ['E2E_TEST_BUSINESS_SLUG', 'E2E_TEST_CLIENT_EMAIL']);

test.describe('Полный цикл бронирования', () => {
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
        await expect(page).toHaveURL(new RegExp(`/b/${slug}/booking\\?branch=.+&service=.+&staff=any.*&step=4`), { timeout: 30_000 });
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
});

/**
 * E2E тест: Акции филиала при бронировании
 *
 * Фикстура (scripts/e2e-seed.mjs) у филиала E2E_TEST_BRANCH_ID: активные «Скидка 20% на первый
 * визит» (first_visit_discount, 20%) и «Каждая 5-я услуга бесплатно» (free_after_n_visits, 5) и
 * выключенная «E2E Завершённая акция». Акция применяется при отметке посещения, поэтому в потоке
 * записи она показывается как «будет применена», а цена записи — цена услуги.
 */

import { test, expect } from './fixtures';

import { signInWithEmailSeed } from './authHelpers';
import { businessDate, completeGuestBooking, expectBookingCreated, reviewBooking, submitBooking, walkPublicBookingToSlots } from './flows';
import { readRequiredEnv, skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('promotion-application.spec.ts', ['E2E_TEST_BUSINESS_SLUG', 'E2E_TEST_MANAGER_EMAIL', 'E2E_TEST_BRANCH_ID']);

// R9: an honest info block, never «К записи применится акция».
const PROMO_ALERT = 'Акции филиала';
const PROMO_NOTE = 'Скидка учитывается при оплате визита, если выполнены условия.';

test.describe('Применение промо при бронировании', () => {
    test('должен показать акцию в потоке записи и создать бронирование', async ({ page }) => {
        const slot = await walkPublicBookingToSlots(page, {
            slug: readRequiredEnv('E2E_TEST_BUSINESS_SLUG'),
            day: businessDate(1),
        });

        // The promotion is part of «Проверка», the confirmation of the visit.
        await reviewBooking(page, slot);
        const promotions = page.getByTestId('booking-promotions');
        await expect(promotions).toContainText(PROMO_ALERT);
        await expect(promotions).toContainText(/Скидка 20%/);
        await expect(promotions).toContainText(PROMO_NOTE);
        await expect(promotions).not.toContainText('применится');

        await submitBooking(page);
        await completeGuestBooking(page, 'Клиент с промо', '+996555123457');
        await expectBookingCreated(page);
    });

    test('должен отобразить информацию о промоакции на странице бизнеса', async ({ page }) => {
        // branch-map.spec adds branches to this business: open the fixture branch, as a home row link does.
        await page.goto(`/b/${readRequiredEnv('E2E_TEST_BUSINESS_SLUG')}?branch=${readRequiredEnv('E2E_TEST_BRANCH_ID')}`);
        // Direction C: one line with the branch's first promotion and «Все акции» to the full list.
        const line = page.getByTestId('promotions-section');
        await expect(line).toContainText(/Скидка 20%|Каждая 5-я услуга бесплатно/);
        await expect(line).toContainText('Все акции');
        await expect(line).toHaveAttribute('href', `/b/${readRequiredEnv('E2E_TEST_BUSINESS_SLUG')}/promotions`);
    });

    test('должен проверить итоговую сумму с примененной промоакцией', async ({ page }) => {
        const slot = await walkPublicBookingToSlots(page, {
            slug: readRequiredEnv('E2E_TEST_BUSINESS_SLUG'),
            day: businessDate(1),
            services: ['Стрижка', 'Укладка'],
        });
        await reviewBooking(page, slot);

        // The visit total is the services' price (500 + 700); the discount applies at payment.
        await expect(page.getByTestId('final-price')).toHaveText('1200 сом');
        await expect(page.getByTestId('review-service')).toContainText('60 мин');
        await expect(page.getByTestId('booking-promotions')).toContainText(PROMO_ALERT);
    });

    test('должен проверить статистику по промоакциям', async ({ page }) => {
        await signInWithEmailSeed(page, readRequiredEnv('E2E_TEST_MANAGER_EMAIL'));
        await page.goto(`/dashboard/branches/${readRequiredEnv('E2E_TEST_BRANCH_ID')}`);

        await expect(page.getByRole('heading', { name: 'Акции филиала' })).toBeVisible();
        const firstVisit = page.locator('div', { hasText: 'Скидка 20% на первый визит' }).last();
        await expect(firstVisit).toBeVisible();
        await expect(page.getByText(/Использовано: \d+ раз/).first()).toBeVisible();
        await expect(page.getByText('E2E Завершённая акция')).toBeVisible();
        await expect(page.getByText('Неактивна').first()).toBeVisible();
    });

    test('должен показать промо с процентной скидкой', async ({ page }) => {
        await page.goto(`/b/${readRequiredEnv('E2E_TEST_BUSINESS_SLUG')}/promotions`);
        await expect(page.getByText('Скидка 20% на первый визит').first()).toBeVisible();
        await expect(page.getByText(/20\s?%/).first()).toBeVisible();
    });

    test('должен показать промо типа "бесплатно"', async ({ page }) => {
        await page.goto(`/b/${readRequiredEnv('E2E_TEST_BUSINESS_SLUG')}/promotions`);
        await expect(page.getByText('Каждая 5-я услуга бесплатно').first()).toBeVisible();
    });

    test('должен не показывать выключенную (завершённую) акцию', async ({ page }) => {
        const slug = readRequiredEnv('E2E_TEST_BUSINESS_SLUG');
        await page.goto(`/b/${slug}?branch=${readRequiredEnv('E2E_TEST_BRANCH_ID')}`);
        await expect(page.getByTestId('promotions-section')).toContainText(/Скидка 20%|Каждая 5-я услуга бесплатно/);
        await expect(page.getByText('E2E Завершённая акция')).toHaveCount(0);

        await page.goto(`/b/${slug}/promotions`);
        await expect(page.getByText('Каждая 5-я услуга бесплатно').first()).toBeVisible();
        await expect(page.getByText('E2E Завершённая акция')).toHaveCount(0);
    });
});

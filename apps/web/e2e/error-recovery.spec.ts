/**
 * E2E: сценарии восстановления после ошибок.
 *
 * Покрывает:
 * - сетевую ошибку /api/staff/finance и повторную загрузку;
 * - сбой загрузки слотов QuickDesk (/dashboard/bookings) и повтор;
 * - ошибку при создании брони в публичном потоке с показом ошибки и повтором;
 * - ответ о созданной записи, который не дошёл до клиента: повтор открывает ту же запись.
 */

import { test, expect } from './fixtures';

import { signInWithEmailSeed } from './authHelpers';
import {
    businessDate,
    chooseService,
    expectBookingCreated,
    expectBookingStep,
    openBookingsTab,
    reviewBooking,
    submitBooking,
    walkPublicBookingToSlots,
} from './flows';
import { clearClientBookings } from './ownSalon';
import { readRequiredEnv, skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('error-recovery.spec.ts', [
    'E2E_TEST_MANAGER_EMAIL',
    'E2E_TEST_STAFF_EMAIL',
    'E2E_TEST_CLIENT_EMAIL',
    'E2E_TEST_BUSINESS_SLUG',
    'SUPABASE_SERVICE_ROLE_KEY',
]);

test.describe('Восстановление после ошибок', () => {
    test.beforeEach(clearClientBookings);

    test('страница /staff/finance восстанавливается после сетевой ошибки', async ({ page }) => {
        await signInWithEmailSeed(page, readRequiredEnv('E2E_TEST_STAFF_EMAIL'));
        let failing = true;
        await page.route('**/api/staff/finance**', async (route) => {
            if (failing) await route.abort('failed');
            else await route.continue();
        });

        await test.step('Первый заход: сетевая ошибка показана, страница не упала', async () => {
            await page.goto('/staff/finance');
            await expect(page.getByText('Ошибка загрузки данных')).toBeVisible({ timeout: 30_000 });
            await expect(page.getByRole('button', { name: 'Попробовать снова' })).toBeVisible();
        });

        await test.step('Повторная загрузка страницы восстанавливает данные', async () => {
            failing = false;
            await page.reload();
            await expect(page.getByText('Сводка по смене').or(page.getByText('Смена не открыта')).first()).toBeVisible({
                timeout: 30_000,
            });
            await expect(page.getByText('Ошибка загрузки данных')).toHaveCount(0);
        });
    });

    test('QuickDesk восстанавливается после сбоя загрузки слотов', async ({ page }) => {
        await signInWithEmailSeed(page, readRequiredEnv('E2E_TEST_MANAGER_EMAIL'));
        let failing = true;
        await page.route('**/rpc/get_free_slots_service_day_v2*', async (route) => {
            if (failing) await route.abort('timedout');
            else await route.continue();
        });

        await openBookingsTab(page, 'Новая запись');
        await page.getByLabel('Филиал', { exact: true }).selectOption({ label: 'E2E Филиал Центр' });
        await page.getByRole('button', { name: 'Завтра', exact: true }).click();
        await page.getByLabel('Мастер', { exact: true }).selectOption({ label: 'E2E Мастер' });
        await chooseService(page);

        await expect(page.getByText('Не удалось загрузить свободное время')).toBeVisible({ timeout: 20_000 });
        await expect(page.getByLabel('Время', { exact: true })).toBeDisabled();

        failing = false;
        await page.getByRole('button', { name: /Повторить|Попробовать/ }).first().click();
        await expect(page.getByLabel('Время', { exact: true })).toBeEnabled({ timeout: 20_000 });
        await expect(page.getByText(/^\d+ вариант/)).toBeVisible();
    });

    test('публичное бронирование показывает ошибку и позволяет повторить после неудачи', async ({ page }) => {
        await signInWithEmailSeed(page, readRequiredEnv('E2E_TEST_CLIENT_EMAIL'));
        let failedOnce = false;
        await page.route('**/api/quick-hold', async (route) => {
            if (!failedOnce) {
                failedOnce = true;
                await route.fulfill({
                    status: 400,
                    contentType: 'application/json',
                    body: JSON.stringify({ ok: false, error: 'validation', message: 'E2E simulated error' }),
                });
                return;
            }
            await route.continue();
        });

        const slot = await walkPublicBookingToSlots(page, {
            slug: readRequiredEnv('E2E_TEST_BUSINESS_SLUG'),
            day: businessDate(3),
        });

        await test.step('Первая попытка: ошибка показана, бронь не создана', async () => {
            await reviewBooking(page, slot);
            await submitBooking(page);
            await expect(page.getByText('E2E simulated error').first()).toBeVisible();
            await expect(page).not.toHaveURL(/\/booking\/[0-9a-f-]{36}/);
            // The choice is kept on «Проверка» for another try.
            await expectBookingStep(page, 'Проверка');
        });

        await test.step('Повторная попытка создаёт бронь', async () => {
            await submitBooking(page);
            await expectBookingCreated(page);
        });
    });

    test('ответ о записи потерялся: время остаётся выбранным, а повтор открывает ту же запись', async ({ page }) => {
        await signInWithEmailSeed(page, readRequiredEnv('E2E_TEST_CLIENT_EMAIL'));
        let answersLost = true;
        const booked: string[] = [];
        await page.route('**/api/quick-hold', async (route) => {
            // The server does its work; only the way back is broken.
            const response = await route.fetch();
            booked.push(((await response.json()) as { data?: { booking_id?: string } }).data?.booking_id ?? `HTTP ${response.status()}`);
            if (answersLost) await route.abort('failed');
            else await route.fulfill({ response });
        });

        const slot = await walkPublicBookingToSlots(page, {
            slug: readRequiredEnv('E2E_TEST_BUSINESS_SLUG'),
            day: businessDate(6),
        });

        await test.step('Ответа нет: сайт не говорит, что записи нет, и не уводит с «Проверки»', async () => {
            await reviewBooking(page, slot);
            await submitBooking(page);
            await expect(page.getByText('Ответ от сервера не пришёл.', { exact: false }).first()).toBeVisible({ timeout: 30_000 });
            // The time is taken now, by this very booking: the step keeps it for the next press.
            await expectBookingStep(page, 'Проверка');
        });

        await test.step('То же нажатие ещё раз: та же запись, а не вторая', async () => {
            answersLost = false;
            await submitBooking(page);
            const id = await expectBookingCreated(page);
            expect(booked.length).toBeGreaterThan(1);
            expect([...new Set(booked)]).toEqual([id]);
        });
    });
});

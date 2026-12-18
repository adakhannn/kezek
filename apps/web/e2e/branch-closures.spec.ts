/**
 * E2E: closing a branch for dates (docs/EXPLICIT_STAFF_SCHEDULES.md, «Закрыть филиал на даты») at 375 px: the bookings of the days are shown
 * first, the public page says until when the branch is closed and refuses these days, and opening brings the same schedule back.
 *
 * Needs SCHEDULE_V2_ENABLED=true on the local web server and migration 20261231310000. Never against production.
 */

import { test, expect } from './fixtures';

import { applyStorageStateCookies, createStorageStateForEmailSeed } from './authHelpers';
import { businessDate } from './flows';
import { readRequiredEnv, skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('branch-closures.spec.ts', ['E2E_TEST_MANAGER_EMAIL', 'E2E_TEST_BUSINESS_SLUG', 'E2E_TEST_BRANCH_ID']);
// eslint-disable-next-line playwright/no-skipped-test
test.skip(process.env.SCHEDULE_V2_ENABLED !== 'true', 'branch-closures.spec.ts needs SCHEDULE_V2_ENABLED=true (local stack only)');

const NOTE = 'E2E ремонт';
const FROM = businessDate(1);
const TO = businessDate(2);

type Closure = { id: string; note: string | null };

test('закрыть филиал при записях, увидеть это на странице салона и открыть снова', async ({ page, browser }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 375, height: 812 });
    await applyStorageStateCookies(page, await createStorageStateForEmailSeed(browser, readRequiredEnv('E2E_TEST_MANAGER_EMAIL')));
    const branch = readRequiredEnv('E2E_TEST_BRANCH_ID');
    const slug = readRequiredEnv('E2E_TEST_BUSINESS_SLUG');

    const openLeftovers = async () => {
        const answer = await (await page.request.get('/api/branches/closures')).json() as { data: { items: Closure[] } };
        const ids = answer.data.items.filter((item) => item.note === NOTE).map((item) => item.id);
        if (ids.length) await page.request.patch('/api/branches/closures', { data: { ids } });
    };
    const day = async (ymd: string) => {
        const answer = await (await page.request.get(`/api/public/availability?day=${ymd}&slug=${slug}&branch=${branch}`)).json() as
            { data: { businesses: { branches: { mask?: string; freeCount?: number; closure?: { until: string; note: string | null } }[] }[] } };
        return answer.data.businesses[0].branches[0];
    };

    await page.goto('/dashboard/schedule');
    await openLeftovers();
    const before = await day(TO);
    expect(before.freeCount).toBeGreaterThan(0);

    try {
        await page.reload();
        const panel = page.getByTestId('branch-closures');
        await expect(panel).toBeVisible({ timeout: 30_000 });
        await panel.getByLabel('Первый день', { exact: true }).fill(FROM);
        await panel.getByLabel('Последний день', { exact: true }).fill(TO);
        await panel.getByLabel(/^Причина/).fill(NOTE);
        await panel.getByRole('button', { name: 'Продолжить' }).click();
        await panel.getByRole('button', { name: /^Закрыть (филиал|все филиалы)$/ }).click();

        // Tomorrow has the seeded booking at 16:00: nothing is closed yet, both ways are offered.
        const list = panel.getByTestId('schedule-conflicts');
        await expect(list.getByRole('link', { name: /16:00 · E2E Отмена/ })).toBeVisible({ timeout: 30_000 });
        expect((await day(TO)).closure).toBeUndefined();
        await list.getByRole('button', { name: 'Закрыть и решить позже' }).click();
        await expect(panel.getByText(/Осталось решить по записям/)).toBeVisible({ timeout: 30_000 });
        await expect(panel.getByTestId('branch-closure').filter({ hasText: NOTE })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);

        expect((await day(FROM)).closure).toEqual({ until: TO, note: NOTE });
        await page.goto(`/b/${slug}?branch=${branch}&d=${FROM}`);
        const closed = page.getByTestId('availability-panel-closed');
        await expect(closed).toContainText('Филиал закрыт по', { timeout: 30_000 });
        await expect(closed).toContainText(NOTE);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);

        await page.goto('/dashboard');
        await expect(page.getByTestId('booking-to-decide').filter({ hasText: 'E2E Отмена' })).toBeVisible({ timeout: 30_000 });

        await page.goto('/dashboard/schedule');
        const item = page.getByTestId('branch-closure').filter({ hasText: NOTE });
        await item.getByRole('button', { name: 'Открыть', exact: true }).click();
        await item.getByRole('button', { name: 'Да, открыть' }).click();
        await expect(item).toBeHidden({ timeout: 30_000 });
        // The same schedule and the same free time as before.
        const after = await day(TO);
        expect([after.mask, after.freeCount, after.closure]).toEqual([before.mask, before.freeCount, undefined]);
    } finally {
        await openLeftovers();
    }
});

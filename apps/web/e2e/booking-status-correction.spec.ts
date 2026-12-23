/**
 * E2E: владелец исправляет отметку визита в течение суток (docs/FINANCE_RULES.md, «Исправление статуса визита»).
 * - «Не пришёл» → «Выполнено», смена дня закрыта: владелец даёт сумму, и визит входит в смену;
 * - обратно: сумма уходит, смена такая же, какой была; история помнит оба исправления;
 * - снова «Выполнено»: визит возвращается таким же, сумму второй раз не спрашивают;
 * - мастер видит, кто и до какого времени может исправить, кнопки у него нет, прямой запрос отвечает 403.
 */
import { expect, test } from './fixtures';
import { addShiftClient, confirmShiftClose, ensureShiftOpen } from './flows';
import { createOwnSalon, OWN_SALON_ENV, openPage as open, pageOf } from './ownSalon';
import { skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('booking-status-correction.spec.ts', OWN_SALON_ENV);

test('владелец исправляет отметку визита вместе с деньгами закрытой смены', async ({ browser }) => {
    test.setTimeout(300_000);
    const salon = await createOwnSalon({ tag: 'correction', name: 'E2E Салон с исправлением', master: 'E2E Мастер исправлений', visitor: 'E2E Отмечен зря' });
    const owner = await pageOf(browser, salon.owner);
    const master = await pageOf(browser, salon.master);
    const visit = `/booking/${salon.visitId}`;
    const shift = async () => {
        const { data, error } = await salon.admin.from('staff_shifts').select('status, total_amount, master_share, salon_share').eq('staff_id', salon.staffId).single();
        if (error) throw new Error(`E2E staff_shifts: ${error.message}`);
        return data;
    };

    await test.step('визит отмечен «Не пришёл», смена дня закрыта', async () => {
        expect((await owner.request.post(`/api/bookings/${salon.visitId}/mark-attendance`, { data: { attended: false } })).status()).toBe(200);
        await open(master, '/staff/finance');
        await ensureShiftOpen(master);
        await addShiftClient(master, { name: 'Клиент смены', service: 'Стрижка', amount: 1000 });
        await master.getByRole('button', { name: /^Текущая смена/ }).first().click();
        await confirmShiftClose(master);
        await expect(master.getByText('Закрыта', { exact: true })).toBeVisible({ timeout: 20_000 });
        expect(await shift()).toEqual({ status: 'closed', total_amount: 1000, master_share: 600, salon_share: 400 });
    });

    await test.step('мастер исправить не может', async () => {
        await open(master, visit);
        await expect(master.getByTestId('booking-correct-owner')).toContainText('владелец может исправить его до');
        await expect(master.getByTestId('booking-correct')).toHaveCount(0);
        expect((await master.request.post(`/api/bookings/${salon.visitId}/correct-status`, { data: { attended: true } })).status()).toBe(403);
    });

    await open(owner, visit);
    const history = owner.getByTestId('booking-history-event');
    const sheet = owner.getByRole('dialog');

    await test.step('«Не пришёл» → «Выполнено»: сумма входит в закрытую смену', async () => {
        await owner.getByTestId('booking-correct').click();
        await expect(sheet).toContainText('Исправить на «Выполнено»?');
        await expect(sheet.getByTestId('correct-amount')).toHaveValue('500', { timeout: 20_000 });
        await sheet.getByTestId('correct-amount').fill('700');
        await expect(sheet.getByTestId('correct-changes')).toContainText('В смену добавится 700 сом');
        await expect(sheet.getByTestId('correct-shift')).toContainText('1 000 сом → 1 700 сом');
        await sheet.getByRole('radio', { name: 'Карта' }).click();
        await sheet.getByTestId('correct-confirm').click();
        await expect(sheet).toHaveCount(0, { timeout: 20_000 });
        await expect(history.filter({ hasText: 'Исправлено на «Выполнено»' })).toHaveCount(1, { timeout: 20_000 });
        expect(await shift()).toEqual({ status: 'closed', total_amount: 1700, master_share: 1020, salon_share: 680 });
    });

    await test.step('обратно на «Не пришёл»: смена как была', async () => {
        await owner.getByTestId('booking-correct').click();
        await expect(sheet).toContainText('Исправить на «Не пришёл»?');
        await expect(sheet.getByTestId('correct-changes')).toContainText('Из смены уйдёт 700 сом', { timeout: 20_000 });
        await sheet.getByTestId('correct-confirm').click();
        await expect(sheet).toHaveCount(0, { timeout: 20_000 });
        await expect(history.filter({ hasText: 'Исправлено на «Не пришёл»' })).toHaveCount(1, { timeout: 20_000 });
        expect(await shift()).toEqual({ status: 'closed', total_amount: 1000, master_share: 600, salon_share: 400 });
    });

    await test.step('и снова «Выполнено»: визит возвращается таким же', async () => {
        await owner.getByTestId('booking-correct').click();
        await expect(sheet.getByTestId('correct-changes')).toContainText('Визит вернётся в смену таким же: 700 сом', { timeout: 20_000 });
        await expect(sheet.getByTestId('correct-amount')).toHaveCount(0);
        await sheet.getByTestId('correct-confirm').click();
        await expect(sheet).toHaveCount(0, { timeout: 20_000 });
        await expect(history.filter({ hasText: 'Исправлено на «Выполнено»' })).toHaveCount(2, { timeout: 20_000 });
        expect(await shift()).toEqual({ status: 'closed', total_amount: 1700, master_share: 1020, salon_share: 680 });
    });

    await owner.context().close();
    await master.context().close();
});

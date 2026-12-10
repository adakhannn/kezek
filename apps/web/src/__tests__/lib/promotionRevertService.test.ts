import { mapPromotionRevertError, revertPromotionUse, runRevertPromotionUseHttp } from '@/lib/promotionRevertService';
import { withManagerContext } from '@/lib/withManagerContext';

jest.mock('@/lib/withManagerContext', () => ({ withManagerContext: jest.fn() }));
jest.mock('@/lib/routeParams', () => ({ getRouteParamUuid: jest.fn(async () => '11111111-1111-4111-8111-111111111111') }));

const BOOKING = '11111111-1111-4111-8111-111111111111';

describe('promotionRevertService (R7)', () => {
    const rpc = jest.fn();
    const admin = { rpc } as never;

    beforeEach(() => {
        rpc.mockReset();
        (withManagerContext as jest.Mock).mockImplementation(async (_req: Request, _scope: string, handler: (ctx: unknown) => unknown) =>
            handler({ admin, bizId: 'biz-1', userId: 'manager-1' }));
    });

    test('calls the service-only command with the business, the actor and a trimmed reason', async () => {
        rpc.mockResolvedValue({ data: { bookingId: BOOKING, restoredAmount: 1500, shiftId: 'shift-1' }, error: null });
        const result = await revertPromotionUse(admin, { bizId: 'biz-1', actorId: 'manager-1', bookingId: BOOKING, reason: '  Ошибка мастера ' });
        expect(result).toEqual({ ok: true, data: { bookingId: BOOKING, restoredAmount: 1500, shiftId: 'shift-1' } });
        expect(rpc).toHaveBeenCalledWith('revert_promotion_use', { p_biz_id: 'biz-1', p_actor_id: 'manager-1', p_booking_id: BOOKING, p_reason: 'Ошибка мастера' });
    });

    test('a short reason is refused before the database', async () => {
        const result = await revertPromotionUse(admin, { bizId: 'biz-1', actorId: 'm', bookingId: BOOKING, reason: ' a ' });
        expect(result).toMatchObject({ ok: false, status: 400, code: 'promotion_revert_reason_required' });
        expect(rpc).not.toHaveBeenCalled();
    });

    test('maps SQL errors to fixed messages, never the database text', () => {
        expect(mapPromotionRevertError({ message: 'PROMOTION_REVERT_SHIFT_CLOSED' })).toMatchObject({
            status: 400, code: 'promotion_revert_shift_closed', message: 'Визит уже учтён в закрытой смене — сначала переоткройте смену.' });
        expect(mapPromotionRevertError({ message: 'PROMOTION_NOT_APPLIED' })).toMatchObject({ status: 404, code: 'promotion_not_applied' });
        expect(mapPromotionRevertError({ code: '42501', message: 'FINANCE_FORBIDDEN' })).toMatchObject({ status: 403, error: 'forbidden' });
        // S2: a deadlock or lock conflict with a save/close of the same shift is a retryable 409, not a 500.
        for (const code of ['40P01', '40001', 'PT409', '55P03']) {
            expect(mapPromotionRevertError({ code, message: 'deadlock detected' })).toEqual({
                status: 409, error: 'conflict', code: 'promotion_revert_retry',
                message: 'Смена сейчас сохраняется или закрывается. Попробуйте ещё раз.' });
        }
        expect(mapPromotionRevertError({ message: 'relation "x" does not exist' })).toEqual({
            status: 500, error: 'internal', message: 'Не удалось отменить акцию' });
    });

    test('HTTP: 200 with the restored amount; malformed JSON is a localized 400', async () => {
        rpc.mockResolvedValue({ data: { bookingId: BOOKING, restoredAmount: 800, shiftId: null }, error: null });
        const ok = await runRevertPromotionUseHttp(new Request('http://localhost/x', { method: 'POST', body: JSON.stringify({ reason: 'Не та скидка' }) }), {});
        expect(ok.status).toBe(200);
        expect((await ok.json()).data).toEqual({ bookingId: BOOKING, restoredAmount: 800, shiftId: null });

        const bad = await runRevertPromotionUseHttp(new Request('http://localhost/x', { method: 'POST', body: '{' }), {});
        expect(bad.status).toBe(400);
        expect((await bad.json()).message).toBe('Проверьте данные акции');

        rpc.mockResolvedValue({ data: null, error: { message: 'PROMOTION_REVERT_SHIFT_CLOSED' } });
        const closed = await runRevertPromotionUseHttp(new Request('http://localhost/x', { method: 'POST', body: JSON.stringify({ reason: 'Не та скидка' }) }), {});
        expect(closed.status).toBe(400);
        expect(await closed.json()).toMatchObject({ error: 'validation', details: { code: 'promotion_revert_shift_closed' } });

        rpc.mockResolvedValue({ data: null, error: { code: '40P01', message: 'deadlock detected' } });
        const retry = await runRevertPromotionUseHttp(new Request('http://localhost/x', { method: 'POST', body: JSON.stringify({ reason: 'Не та скидка' }) }), {});
        expect(retry.status).toBe(409);
        expect(await retry.json()).toMatchObject({ error: 'conflict', details: { code: 'promotion_revert_retry' } });
    });
});

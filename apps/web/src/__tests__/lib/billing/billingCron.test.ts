/**
 * @jest-environment node
 */
import { GET } from '@/app/api/cron/billing-daily/route';
import { runBillingDaily } from '@/lib/billing/billingCronService';
import { renderBillingNotice } from '@/lib/billing/billingNotifications';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

const plans = { salon: { name_ru: 'Салон', name_ky: 'Салон', name_en: 'Salon' } };

/** Tables that answer every request with an error. */
function unreadable() {
    const chain: Record<string, unknown> = { then: (done: (answer: unknown) => unknown) => done({ data: null, error: { code: 'XX000' } }) };
    for (const step of ['select', 'update', 'eq', 'is', 'lt', 'or', 'order', 'range']) chain[step] = () => chain;
    return chain;
}

describe('runBillingDaily', () => {
    it('sends each queued reminder once and marks it sent or failed', async () => {
        const rpc = jest.fn(async (name: string) => name === 'billing_daily_tick'
            ? { data: { launched: true, past_due: 1, notifications: [
                { id: 'n1', biz_id: 'b1', kind: 'renewal_due', period_key: '2026-12-31:d7', payload: { number: 'KZ-2026-000001' } },
                { id: 'n2', biz_id: 'b2', kind: 'past_due', period_key: '2026-12-01', payload: {} },
                { id: 'n3', biz_id: 'b3', kind: 'unknown_kind', period_key: 'x', payload: {} },
            ] }, error: null }
            : { data: null, error: null });
        const send = jest.fn()
            .mockResolvedValueOnce({ sent: true, channels: ['telegram'] })
            .mockResolvedValueOnce({ sent: false, channels: [] });
        const now = new Date('2026-12-24T02:00:00Z');

        const result = await runBillingDaily({ rpc, from: unreadable, auth: {} } as never, now, send);

        expect(rpc).toHaveBeenCalledWith('billing_daily_tick', { p_now: now.toISOString() });
        expect(send).toHaveBeenCalledTimes(2);
        expect(send).toHaveBeenNthCalledWith(1, { bizId: 'b1', kind: 'renewal_due', payload: { number: 'KZ-2026-000001' } });
        expect(rpc).toHaveBeenCalledWith('mark_billing_notification', { p_id: 'n1', p_sent: true, p_channels: ['telegram'] });
        expect(rpc).toHaveBeenCalledWith('mark_billing_notification', { p_id: 'n2', p_sent: false, p_channels: [] });
        expect(rpc).toHaveBeenCalledWith('mark_billing_notification', { p_id: 'n3', p_sent: true, p_channels: [] });
        // The places without WhatsApp messages cannot be read here: the reminders go out all the same.
        expect(result).toEqual({ ok: true, data: { launched: true, past_due: 1, whatsapp_used_up: 0, notifications: { queued: 3, sent: 2, failed: 1 } } });
    });

    it('reports a failed tick', async () => {
        const rpc = jest.fn().mockResolvedValue({ data: null, error: { code: 'XX000' } });
        expect(await runBillingDaily({ rpc } as never, new Date(), jest.fn())).toEqual({ ok: false });
    });
});

describe('GET /api/cron/billing-daily', () => {
    it('refuses a request without the cron secret', async () => {
        process.env.CRON_SECRET = 'synthetic-secret';
        const response = await GET(new Request('http://localhost/api/cron/billing-daily'));
        expect(response.status).toBe(401);
    });
});

describe('renderBillingNotice', () => {
    it('names the plan, the date in the business calendar and the amount in the owner language', () => {
        const payload = { number: 'KZ-2026-000007', total_tyiyn: 249000, plan_code: 'salon', period_end: '2026-12-31T19:00:00Z' };
        const ru = renderBillingNotice('renewal_due', 'ru', { business: 'Салон Ай', tz: 'Asia/Bishkek', plans, payload, origin: 'https://kelchi.kg' });
        expect(ru.subject).toBe('Kelchi: счёт KZ-2026-000007 на продление тарифа');
        expect(ru.text).toContain('«Салон Ай»: оплаченный период тарифа «Салон» заканчивается 01.01.2027.');
        expect(ru.text).toMatch(/2\s490 сом/);
        expect(ru.text).toContain('https://kelchi.kg/dashboard/billing');
        const en = renderBillingNotice('renewal_due', 'en', { business: 'Ai', tz: 'Asia/Bishkek', plans, payload, origin: 'https://kelchi.kg' });
        expect(en.text).toContain('the Salon plan ends on 01.01.2027');
    });

    it('a rejection carries the reason', () => {
        const ky = renderBillingNotice('payment_rejected', 'ky', { business: 'Ай', tz: 'Asia/Bishkek', plans, payload: { number: 'KZ-1', reason: 'сумма не найдена' }, origin: 'o' });
        expect(ky.text).toContain('сумма не найдена');
    });
});

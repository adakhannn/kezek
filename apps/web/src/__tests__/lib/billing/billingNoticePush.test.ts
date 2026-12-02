import { sendBillingNotice } from '@/lib/billing/billingNotifications';
import { getRecipient } from '@/lib/businessRoleApplicationNotificationService';
import { sendOutboxDelivery } from '@/lib/notifications/outboxTransport';
import { listPushTokens } from '@/lib/pushTokens';
import { sendEmail } from '@/lib/senders/email';
import { sendTelegram } from '@/lib/senders/telegram';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/env', () => ({ getSiteOrigin: () => 'https://kezek.example' }));
jest.mock('@/lib/senders/email', () => ({ sendEmail: jest.fn() }));
jest.mock('@/lib/senders/telegram', () => ({ sendTelegram: jest.fn() }));
jest.mock('@/lib/businessRoleApplicationNotificationService', () => ({ getRecipient: jest.fn() }));
jest.mock('@/lib/pushTokens', () => ({ listPushTokens: jest.fn(), removeInvalidPushToken: jest.fn() }));
jest.mock('@/lib/notifications/outboxTransport', () => ({ sendOutboxDelivery: jest.fn() }));

const bizId = '22222222-2222-4222-8222-222222222222';
const ownerId = '33333333-3333-4333-8333-333333333333';

function admin() {
    const tables: Record<string, unknown> = {
        businesses: { data: { name: 'Low Fade', owner_id: ownerId, tz: 'Asia/Bishkek' }, error: null },
        billing_plans: { data: [{ code: 'studio', name_ru: 'Студия', name_ky: 'Студия', name_en: 'Studio' }], error: null },
    };
    return {
        auth: {},
        from: jest.fn((table: string) => {
            const chain: Record<string, unknown> = {};
            for (const method of ['select', 'eq']) chain[method] = jest.fn(() => chain);
            chain.maybeSingle = jest.fn(async () => tables[table]);
            chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(tables[table]).then(resolve);
            return chain;
        }),
    };
}

const notice = { bizId, kind: 'renewal_due' as const, payload: { period_end: '2026-12-20T06:00:00Z', plan_code: 'studio', number: 'KZ-2026-000002', total_tyiyn: 99000 } };

beforeEach(() => {
    jest.clearAllMocks();
    (getRecipient as jest.Mock).mockResolvedValue({ locale: 'ru', canReceiveEmail: false, emails: [], canReceiveTelegram: false, telegramId: null });
    (sendEmail as jest.Mock).mockResolvedValue(undefined);
    (sendTelegram as jest.Mock).mockResolvedValue(undefined);
});

test('a tariff reminder is pushed to every app install of the owner; a tap opens the business plan', async () => {
    (listPushTokens as jest.Mock).mockResolvedValue([{ user_id: ownerId, token: 'ExponentPushToken[aaaaaaaaaaaa]' }, { user_id: ownerId, token: 'ExponentPushToken[bbbbbbbbbbbb]' }]);
    (sendOutboxDelivery as jest.Mock).mockResolvedValue('ticket-1');

    const result = await sendBillingNotice(admin() as never, notice);

    expect(listPushTokens).toHaveBeenCalledWith(expect.anything(), [ownerId]);
    expect(sendOutboxDelivery).toHaveBeenCalledTimes(2);
    const [, delivery] = (sendOutboxDelivery as jest.Mock).mock.calls[0];
    expect(delivery).toMatchObject({
        channel: 'push',
        payload: { to: 'ExponentPushToken[aaaaaaaaaaaa]', data: { type: 'billing', bizId, kind: 'renewal_due' } },
    });
    expect(typeof delivery.payload.title).toBe('string');
    expect(delivery.payload.body.length).toBeLessThanOrEqual(240);
    expect(result).toEqual({ sent: true, channels: ['push'] });
});

test('a failed push alone is a retry; no tokens and no other channel is "no channel"', async () => {
    (listPushTokens as jest.Mock).mockResolvedValue([{ user_id: ownerId, token: 'ExponentPushToken[aaaaaaaaaaaa]' }]);
    (sendOutboxDelivery as jest.Mock).mockRejectedValue(new Error('provider_outcome_unknown'));
    await expect(sendBillingNotice(admin() as never, notice)).resolves.toEqual({ sent: false, channels: [] });

    (listPushTokens as jest.Mock).mockResolvedValue([]);
    await expect(sendBillingNotice(admin() as never, notice)).resolves.toEqual({ sent: true, channels: [], skipped: 'no_channel' });
});

test('unavailable push tokens do not stop Telegram', async () => {
    (getRecipient as jest.Mock).mockResolvedValue({ locale: 'ru', canReceiveEmail: false, emails: [], canReceiveTelegram: true, telegramId: 42 });
    (listPushTokens as jest.Mock).mockRejectedValue(new Error('LIST'));

    await expect(sendBillingNotice(admin() as never, notice)).resolves.toEqual({ sent: true, channels: ['telegram'] });
    expect(sendOutboxDelivery).not.toHaveBeenCalled();
});

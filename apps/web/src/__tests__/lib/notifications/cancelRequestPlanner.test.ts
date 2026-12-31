jest.mock('@/lib/businessManagerAccess', () => ({ listBusinessManagerUserIds: jest.fn() }));
jest.mock('@/lib/pushTokens', () => ({ listPushTokens: jest.fn() }));
jest.mock('@/lib/env', () => ({
    getEmailFrom: jest.fn(() => 'noreply@kezek.test'), getSiteOrigin: () => 'https://kezek.test', getTimezone: () => 'Asia/Bishkek',
    getEmailReplyTo: () => undefined,
}));

import { listBusinessManagerUserIds } from '@/lib/businessManagerAccess';
import { getEmailFrom } from '@/lib/env';
import { planCancelRequest } from '@/lib/notifications/cancelRequestPlanner';
import type { BookingRow } from '@/lib/notifications/types';
import { listPushTokens } from '@/lib/pushTokens';

const profiles: Record<string, unknown>[] = [];
const emails: Record<string, unknown>[] = [];
const rpc = jest.fn();
const getUserById = jest.fn();
const from = (table: string) => {
    const query = { select: () => query, in: () => query, eq: () => query, then: (done: (value: unknown) => unknown) => done({ data: table === 'profiles' ? profiles : emails, error: null }) };
    return query;
};
const admin = { rpc, from, auth: { admin: { getUserById } } } as never;

const booking = {
    id: 'booking-1', status: 'confirmed', start_at: '2034-01-02T05:00:00Z', end_at: '2034-01-02T06:00:00Z', created_at: '2034-01-01T05:00:00Z',
    notification_revision: 3, client_id: 'client', client_name: 'Нурия', client_phone: '+996555000111', client_email: 'client@kezek.test', biz_id: 'biz',
    services: [{ name_ru: 'Стрижка', name_ky: null, name_en: null, duration_min: 60 }], staff: { full_name: 'Айгуль' },
    biz: { name: 'Салон', owner_id: 'owner', tz: 'Asia/Bishkek', email_notify_to: ['desk@kezek.test'], address: null, phones: null, slug: 'salon' }, branches: null,
} as unknown as BookingRow;
const notice = (over: object = {}) => ({ staff_name: 'Айгуль', reason_code: 'master_unavailable', reason_text: null, recipients: ['owner', 'manager'], ...over });

beforeEach(() => {
    jest.clearAllMocks();
    profiles.length = 0;
    emails.length = 0;
    jest.mocked(getEmailFrom).mockReturnValue('noreply@kezek.test');
    jest.mocked(listPushTokens).mockResolvedValue([]);
    rpc.mockResolvedValue({ data: notice(), error: null });
    getUserById.mockResolvedValue({ data: { user: { email: 'owner@kezek.test' } }, error: null });
});

const channels = (deliveries: { channel: string; payload: Record<string, unknown> }[]) =>
    deliveries.map(({ channel, payload }) => `${channel}:${[payload.to ?? payload.chat_id].flat().join()}`).sort();

test('one channel for each person: Telegram, else the app, else e-mail; never the client', async () => {
    rpc.mockResolvedValue({ data: notice({ recipients: ['owner', 'manager', 'admin'] }), error: null });
    profiles.push(
        { id: 'owner', full_name: 'Ада', preferred_locale: 'ky', notify_email: true, telegram_id: 7, notify_telegram: false, telegram_verified: true },
        { id: 'manager', full_name: 'Бек', preferred_locale: null, notify_email: true, telegram_id: 8, notify_telegram: true, telegram_verified: true },
        { id: 'admin', full_name: 'Эля', preferred_locale: 'en', notify_email: true, telegram_id: 9, notify_telegram: false, telegram_verified: true },
    );
    emails.push({ user_id: 'manager', email: 'manager@kezek.test' }, { user_id: 'admin', email: 'admin@kezek.test' });
    const updated_at = new Date().toISOString();
    jest.mocked(listPushTokens).mockResolvedValue([{ user_id: 'owner', token: 'ExponentPushToken[a]', updated_at }, { user_id: 'manager', token: 'ExponentPushToken[b]', updated_at }]);
    const deliveries = await planCancelRequest(admin, booking, 'cancel_request', 'event-1');
    expect(rpc).toHaveBeenCalledWith('booking_cancel_request_notice', { p_event_id: 'event-1' });
    expect(channels(deliveries)).toEqual(['email:admin@kezek.test', 'push:ExponentPushToken[a]', 'telegram:8']);
    // B-023: whom each message is for, so that a retry can ask whether they still may read it.
    expect(deliveries.map(({ recipient }) => recipient?.userId).sort()).toEqual(['admin', 'manager', 'owner']);

    const push = deliveries.find((item) => item.channel === 'push')!.payload as { title: string; body: string; data: unknown };
    expect(push.title).toBe('Чебер кардарды кабыл ала албайт');
    expect(push.data).toEqual({ bookingId: 'booking-1', type: 'cancel_request' });
    const telegram = String(deliveries.find((item) => item.channel === 'telegram')!.payload.text);
    expect(telegram).toContain('Мастер не сможет принять клиента');
    expect(telegram).toContain('Айгуль');
    expect(telegram).toContain('Не смогу в это время');
    expect(telegram).toContain('Клиент пока ничего не знает');
    expect(telegram).toContain('https://kezek.test/booking/booking-1');
    const mail = deliveries.find((item) => item.channel === 'email')!.payload as { subject: string; text: string; attachments?: unknown };
    expect(mail.subject).toBe("Kelchi: A master cannot take a client");
    expect(mail.attachments).toBeUndefined();
});

test('the typed reason reaches the managers, escaped where the channel reads markup', async () => {
    rpc.mockResolvedValue({ data: notice({ reason_code: 'other', reason_text: 'Уеду <b>рано</b>', recipients: ['manager'] }), error: null });
    profiles.push({ id: 'manager', full_name: 'Бек', preferred_locale: 'ru', telegram_id: 8, notify_telegram: true, telegram_verified: true });
    const [delivery] = await planCancelRequest(admin, booking, 'cancel_request', 'event-1');
    expect(String(delivery.payload.text)).toContain('Уеду &lt;b&gt;рано&lt;/b&gt;');
});

test('the owner without a connected channel gets it at the sign-in address, nobody at all — at the addresses of the business', async () => {
    rpc.mockResolvedValue({ data: notice({ recipients: ['owner'] }), error: null });
    profiles.push({ id: 'owner', full_name: 'Ада', preferred_locale: 'ru', notify_email: true });
    expect(channels(await planCancelRequest(admin, booking, 'cancel_request', 'event-1'))).toEqual(['email:owner@kezek.test']);
    profiles[0].notify_email = false;
    expect(channels(await planCancelRequest(admin, booking, 'cancel_request', 'event-1'))).toEqual(['email:desk@kezek.test']);
    jest.mocked(getEmailFrom).mockReturnValue('');
    expect(await planCancelRequest(admin, booking, 'cancel_request', 'event-1')).toEqual([]);
});

test('a refusal goes to the master only, not to the business', async () => {
    rpc.mockResolvedValue({ data: notice({ recipients: ['master'] }), error: null });
    expect(await planCancelRequest(admin, booking, 'cancel_request_declined', 'event-2')).toEqual([]);
    emails.push({ user_id: 'master', email: 'master@kezek.test' });
    const [delivery] = await planCancelRequest(admin, booking, 'cancel_request_declined', 'event-2');
    expect(delivery.recipient).toEqual({ userId: 'master', access: 'staff' });
    const mail = delivery.payload as { to: string[]; subject: string; text: string };
    expect(mail.to).toEqual(['master@kezek.test']);
    expect(mail.subject).toBe('Kelchi: Запись остаётся за вами');
    expect(mail.text).toContain('решил оставить запись');
    expect(getUserById).not.toHaveBeenCalled();
});

test('a settled request has nothing to say; a failed read is retried, not dropped', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null });
    expect(await planCancelRequest(admin, booking, 'cancel_request', 'event-1')).toEqual([]);
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'down' } });
    await expect(planCancelRequest(admin, booking, 'cancel_request', 'event-1')).rejects.toThrow('CANCEL_REQUEST_NOTICE_READ_FAILED');
});

test('an administrator of the branch reads the request without the number of the client', async () => {
    const card = { ...booking, biz: { ...(booking as unknown as { biz: object }).biz, id: 'biz' } } as unknown as BookingRow;
    rpc.mockResolvedValue({ data: notice({ recipients: ['manager', 'admin'] }), error: null });
    emails.push({ user_id: 'manager', email: 'manager@kezek.test' }, { user_id: 'admin', email: 'admin@kezek.test' });
    jest.mocked(listBusinessManagerUserIds).mockResolvedValue(['owner', 'manager']);
    const deliveries = await planCancelRequest(admin, card, 'cancel_request', 'event-1');
    const text = (user: string) => JSON.stringify(deliveries.find(({ payload }) => String(payload.to).includes(user))!.payload);
    expect(text('manager@')).toContain('996555000111');
    expect(text('admin@')).not.toMatch(/996555000111|client@kezek/);
});

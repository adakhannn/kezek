import { listManagerPushRecipients } from '@/lib/notifications/managerPushRecipients';
import { ParticipantDataService } from '@/lib/notifications/ParticipantDataService';
import { planQueueEvent, queueMessageTexts } from '@/lib/notifications/queueEventPlanner';
import type { BookingRow, ParticipantData } from '@/lib/notifications/types';
import { readContacts } from '@/lib/notifications/teamDeliveries';
import { listPushTokens } from '@/lib/pushTokens';

jest.mock('@/lib/notifications/ParticipantDataService');
jest.mock('@/lib/notifications/managerPushRecipients', () => ({ listManagerPushRecipients: jest.fn() }));
jest.mock('@/lib/pushTokens', () => ({ listPushTokens: jest.fn() }));
jest.mock('@/lib/notifications/teamDeliveries', () => ({ readContacts: jest.fn(async () => new Map()) }));

const participant = (values: Partial<ParticipantData> = {}): ParticipantData => ({
    email: 'client@example.invalid', notificationEmails: ['client@example.invalid'], name: 'Synthetic', phone: null, whatsappPhone: null,
    telegramId: null, notifyEmail: true, notifyWhatsApp: true, notifyTelegram: true, whatsappVerified: true, telegramVerified: false, ...values,
});
const booking: BookingRow = {
    id: 'booking-1', notification_revision: 2, status: 'confirmed', source: 'walk_in',
    start_at: '2034-01-01T08:40:00Z', end_at: '2034-01-01T09:10:00Z', created_at: '2034-01-01T08:00:00Z',
    client_id: 'client-1', client_name: null, client_email: null, client_phone: null,
    services: { name_ru: 'Стрижка', name_en: 'Haircut', duration_min: 30, price_from: 500, price_to: 500 },
    staff: { full_name: 'Азамат', email: null, phone: null, user_id: 'master-1' }, branches: { name: 'Центр', address: null },
    biz: { id: 'biz-1', name: 'Barber <Osh>', tz: 'Asia/Bishkek', slug: 'barber', address: null, phones: null, email_notify_to: null, owner_id: 'owner-1' },
};
const now = Date.parse('2034-01-01T08:00:00Z');

/** Service-role reads: the ticket of the booking and a profile locale. */
function admin(ticket: { id: string; status: string; close_reason: string | null; desk_device_id?: string | null } | null, locale: string | null = 'ru') {
    return {
        from: jest.fn((table: string) => {
            const chain = {
                select: jest.fn(() => chain), eq: jest.fn(() => chain),
                maybeSingle: jest.fn(async () => ({ data: table === 'walk_in_queue_entries' ? ticket : { preferred_locale: locale }, error: null })),
            };
            return chain;
        }),
    };
}

function mockClient(client: ParticipantData) {
    jest.mocked(ParticipantDataService).mockImplementation(() => ({
        getClientData: jest.fn().mockResolvedValue(client),
    }) as unknown as ParticipantDataService);
}

const waiting = { id: 'entry-1', status: 'waiting', close_reason: null };

beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(listPushTokens).mockResolvedValue([]);
    jest.mocked(listManagerPushRecipients).mockResolvedValue([]);
});

test('the texts: the master, the time in the business zone, the salon; never a past time', () => {
    expect(queueMessageTexts(booking, 'queue_next', waiting, 'ru', now))
        .toEqual({ title: 'Вы следующий', body: 'Вы следующий к мастеру Азамат, примерно в 14:40. Barber <Osh>' });
    expect(queueMessageTexts(booking, 'queue_next', waiting, 'en', Date.parse('2034-01-01T09:00:00Z')).body)
        .toBe('You are next for Азамат, at about 15:00. Barber <Osh>');
    expect(queueMessageTexts(booking, 'queue_called', waiting, 'ky', now).body).toBe('Азамат чебер даяр, келиңиз. Barber <Osh>');
    expect(queueMessageTexts(booking, 'queue_closed', { id: 'e', status: 'skipped', close_reason: 'no_show' }, 'ru', now).body)
        .toBe('Вас позвали, но вы не подошли. Место в очереди к мастеру Азамат закрыто. Если вы сейчас у мастера, откройте «Моя очередь» и нажмите «Я у мастера».');
    expect(queueMessageTexts(booking, 'queue_closed', { id: 'e', status: 'expired', close_reason: 'shift_closed' }, 'ru', now).body)
        .toBe('Очередь к мастеру Азамат на сегодня закрыта. Barber <Osh>');
});

test('every queue event and every way a ticket closes reads as a finished sentence in ru, ky and en', () => {
    const tickets = [
        waiting,
        ...['no_show', 'removed', 'booking_cancelled', 'shift_closed', 'day_ended', 'stale', 'staff_inactive']
            .map((reason) => ({ id: 'e', status: reason === 'no_show' ? 'skipped' : reason === 'removed' || reason === 'booking_cancelled' ? 'removed' : 'expired', close_reason: reason })),
    ];
    for (const locale of ['ru', 'ky', 'en'] as const) {
        for (const type of ['queue_joined', 'queue_next', 'queue_called', 'queue_closed', 'queue_here'] as const) {
            for (const ticket of type === 'queue_closed' || type === 'queue_here' ? tickets.slice(1) : [waiting]) {
                const { title, body } = queueMessageTexts(booking, type, ticket, locale, now);
                for (const text of [title, body]) {
                    expect(text).not.toMatch(/\{\w+\}|server\.notifications|undefined|null/);
                    expect(text.trim().length).toBeGreaterThan(5);
                }
                if (type !== 'queue_joined') expect(body).toContain('Азамат');
            }
        }
    }
});

test('the client: push to every install, with the ticket in the data; e-mail and WhatsApp are never used', async () => {
    mockClient(participant({ telegramId: 7, telegramVerified: true }));
    jest.mocked(listPushTokens).mockResolvedValue([
        { user_id: 'client-1', token: 'ExponentPushToken[aaaaaaaaaaaa]' }, { user_id: 'client-1', token: 'ExponentPushToken[bbbbbbbbbbbb]' },
    ]);
    const plan = await planQueueEvent(admin({ id: 'entry-1', status: 'called', close_reason: null }) as never, booking, 'queue_called', now);
    expect(plan.map(value => value.channel)).toEqual(['push', 'push']);
    expect(plan[0].payload).toMatchObject({
        title: 'Мастер готов', body: 'Мастер Азамат готов, подходите. Barber <Osh>',
        data: { type: 'queue', event: 'queue_called', bookingId: 'booking-1', entryId: 'entry-1' },
    });
    expect(listPushTokens).toHaveBeenCalledWith(expect.anything(), ['client-1']);
});

test('the client without the app: Telegram when linked and verified, HTML-escaped', async () => {
    mockClient(participant({ telegramId: 7, telegramVerified: true, locale: 'en' }));
    const plan = await planQueueEvent(admin(waiting) as never, booking, 'queue_next', now);
    expect(plan).toHaveLength(1);
    expect(plan[0].channel).toBe('telegram');
    expect(plan[0].payload).toMatchObject({ chat_id: 7, parse_mode: 'HTML' });
    expect(plan[0].payload.text).toBe('<b>You are next</b>\nYou are next for Азамат, at about 14:40. Barber &lt;Osh&gt;');
});

test('a place that was closed in Telegram: the link to the page with «Я у мастера», and only for a place that can be answered', async () => {
    process.env.NEXT_PUBLIC_SITE_ORIGIN = 'https://kezek.example';
    mockClient(participant({ telegramId: 7, telegramVerified: true }));
    const text = async (status: string, close_reason: string) =>
        (await planQueueEvent(admin({ id: 'entry-1', status, close_reason }) as never, booking, 'queue_closed', now))[0].payload.text;
    expect(await text('skipped', 'no_show')).toMatch(/нажмите «Я у мастера»\.\n\n<a href="https:\/\/[^"]+\/cabinet\/queue\?entry=entry-1">Открыть «Моя очередь»<\/a>$/);
    expect(await text('removed', 'removed')).toContain('/cabinet/queue?entry=entry-1');
    expect(await text('expired', 'day_ended')).not.toMatch(/<a |Я у мастера/);
});

test('«Я у мастера»: the master and the owner hear who says it and what was marked', async () => {
    mockClient(participant({ name: 'Айгуль', telegramId: 9, telegramVerified: true }));
    jest.mocked(listManagerPushRecipients).mockResolvedValue([{ userId: 'owner-1', locale: 'en' }]);
    jest.mocked(listPushTokens).mockResolvedValue([
        { user_id: 'master-1', token: 'ExponentPushToken[master000001]' }, { user_id: 'owner-1', token: 'ExponentPushToken[owner0000001]' }, { user_id: 'client-1', token: 'ExponentPushToken[client000001]' },
    ]);
    const skipped = { id: 'entry-1', status: 'skipped', close_reason: 'no_show' };
    const plan = await planQueueEvent(admin(skipped) as never, booking, 'queue_here', now);
    expect(plan.map(({ payload, recipient }) => [payload.to, recipient])).toEqual([
        ['ExponentPushToken[master000001]', { userId: 'master-1', access: 'staff' }], ['ExponentPushToken[owner0000001]', { userId: 'owner-1', access: 'manager' }],
    ]);
    expect(plan[0].payload).toMatchObject({
        title: 'Клиент сообщил: «Я у мастера»', data: { event: 'queue_here', bookingId: 'booking-1', entryId: 'entry-1' },
        body: 'Айгуль, мастер Азамат: отметили «Не подошёл», а клиент сообщил, что он у мастера. Вернуть его в очередь можно в течение часа. Barber <Osh>',
    });
    // Without a name, and a place that was taken out: it cannot be put back.
    expect(queueMessageTexts(booking, 'queue_here', { ...skipped, status: 'removed' }, 'ru', now).body)
        .toBe('Клиент, мастер Азамат: место убрали из очереди, а клиент сообщил, что он у мастера. Barber <Osh>');
});

test('a place taken at the tablet is news for the master; the owner hears it only when nothing reaches the master', async () => {
    const tablet = { ...waiting, desk_device_id: 'tablet-1' };
    const owner = { user_id: 'owner-1', token: 'ExponentPushToken[owner0000001]' };
    jest.mocked(listManagerPushRecipients).mockResolvedValue([{ userId: 'owner-1', locale: 'ru' }]);
    jest.mocked(listPushTokens).mockImplementation(async (_admin, ids) => [owner, { user_id: 'master-1', token: 'ExponentPushToken[master000001]' }].filter(({ user_id }) => ids.includes(user_id)));
    expect((await planQueueEvent(admin(tablet) as never, booking, 'queue_joined', now)).map(({ payload }) => payload.to)).toEqual(['ExponentPushToken[master000001]']);
    expect(listManagerPushRecipients).not.toHaveBeenCalled();
    jest.mocked(listPushTokens).mockImplementation(async (_admin, ids) => [owner].filter(({ user_id }) => ids.includes(user_id)));
    expect((await planQueueEvent(admin(tablet) as never, booking, 'queue_joined', now)).map(({ payload }) => payload.to)).toEqual([owner.token]);
});

test('nobody to reach: an unverified Telegram, a desk ticket without an account, a missing ticket', async () => {
    mockClient(participant({ telegramId: 7, telegramVerified: false }));
    expect(await planQueueEvent(admin(waiting) as never, booking, 'queue_called', now)).toEqual([]);
    expect(await planQueueEvent(admin(waiting) as never, { ...booking, client_id: null, client_name: 'Гость' }, 'queue_called', now)).toEqual([]);
    expect(await planQueueEvent(admin(null) as never, booking, 'queue_called', now)).toEqual([]);
});

test('queue_joined: who has no app hears it in Telegram; a shared chat gets one message, and nobody hears it twice', async () => {
    jest.mocked(listManagerPushRecipients).mockResolvedValue([{ userId: 'owner-1', locale: 'en' }, { userId: 'manager-1', locale: 'ru' }, { userId: 'manager-2', locale: 'ru' }]);
    jest.mocked(listPushTokens).mockResolvedValue([{ user_id: 'owner-1', token: 'ExponentPushToken[owner0000001]' }]);
    const contact = (telegramId: number | null) => ({ name: null, locale: 'ru' as const, telegramId, notifyEmail: true, emails: ['a@example.invalid'] });
    jest.mocked(readContacts).mockResolvedValueOnce(new Map([['master-1', contact(7)], ['manager-1', contact(7)], ['manager-2', contact(null)]]));
    const plan = await planQueueEvent(admin(waiting, 'ky') as never, booking, 'queue_joined', now);
    expect(plan.map(value => value.channel)).toEqual(['push', 'telegram']);
    expect(plan[1]).toMatchObject({ recipient: { userId: 'master-1', access: 'staff' }, payload: { chat_id: 7, parse_mode: 'HTML' } });
    expect(plan[1].payload.text).toContain('<b>Кезекте жаңы кардар</b>');
    // The owner has the app: no second channel is even asked for.
    expect(jest.mocked(readContacts).mock.calls[0][1]).toEqual(['master-1', 'manager-1', 'manager-2']);
});

test('queue_joined: the master and the managers by push, each install once, in their own language', async () => {
    jest.mocked(listManagerPushRecipients).mockResolvedValue([{ userId: 'owner-1', locale: 'en' }]);
    jest.mocked(listPushTokens).mockResolvedValue([
        { user_id: 'master-1', token: 'ExponentPushToken[master000001]' },
        { user_id: 'owner-1', token: 'ExponentPushToken[owner0000001]' },
        { user_id: 'owner-1', token: 'ExponentPushToken[master000001]' },
    ]);
    const plan = await planQueueEvent(admin(waiting, 'ky') as never, booking, 'queue_joined', now);
    expect(listManagerPushRecipients).toHaveBeenCalledWith(expect.anything(), 'biz-1', 'owner-1');
    expect(plan.map(value => value.payload.to)).toEqual(['ExponentPushToken[master000001]', 'ExponentPushToken[owner0000001]']);
    expect(plan[0].payload).toMatchObject({ title: 'Кезекте жаңы кардар' });
    expect(plan[1].payload).toMatchObject({ title: 'New client in the queue', body: 'A client joined the queue for Азамат: Haircut, at about 14:40' });
    expect(ParticipantDataService).not.toHaveBeenCalled();
});

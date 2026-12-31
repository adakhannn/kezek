import { planBookingNotifications, prepareBookingNotificationContext } from '@/lib/notifications/BookingNotificationPlanner';
import { ParticipantDataService } from '@/lib/notifications/ParticipantDataService';
import type { BookingRow, ParticipantData } from '@/lib/notifications/types';
import { getEmailFrom, getWhatsAppBookingTemplateLanguage, getWhatsAppBookingTemplateName } from '@/lib/env';
import { listPushTokens } from '@/lib/pushTokens';
import { listManagerPushRecipients } from '@/lib/notifications/managerPushRecipients';

jest.mock('@/lib/notifications/ParticipantDataService');
jest.mock('@/lib/pushTokens', () => ({ listPushTokens: jest.fn() }));
jest.mock('@/lib/notifications/managerPushRecipients', () => ({ listManagerPushRecipients: jest.fn() }));
jest.mock('@/lib/env', () => ({ getEmailFrom: jest.fn(() => 'Kelchi <synthetic@example.invalid>'), getSiteOrigin: () => 'https://example.invalid', getTimezone: () => 'Asia/Bishkek',
    getWhatsAppBookingTemplateName: jest.fn(), getWhatsAppBookingTemplateLanguage: jest.fn() }));

const TEMPLATES = { confirmed: 'kezek_booking_confirmed', cancelled: 'kezek_booking_cancelled', reminder: 'kezek_booking_reminder' };
function configureTemplates(names: Partial<typeof TEMPLATES> = TEMPLATES, languages: Partial<Record<'default' | 'ky' | 'en', string>> = {}) {
    jest.mocked(getWhatsAppBookingTemplateName).mockImplementation(kind => names[kind] ?? '');
    jest.mocked(getWhatsAppBookingTemplateLanguage).mockImplementation(locale => languages[locale] ?? (locale === 'default' ? 'ru' : ''));
}

const participant = (values: Partial<ParticipantData> = {}): ParticipantData => ({
    email: null, notificationEmails: [], name: 'Synthetic', phone: null, whatsappPhone: null, telegramId: null,
    notifyEmail: true, notifyWhatsApp: true, notifyTelegram: true, whatsappVerified: false, telegramVerified: false, ...values,
});
const booking: BookingRow = { id: 'booking', notification_revision: 1, status: 'confirmed',
    start_at: '2035-01-01T10:00:00Z', end_at: '2035-01-01T10:30:00Z', created_at: '2034-01-01T10:00:00Z',
    client_id: 'client', client_name: 'Synthetic', client_email: null, client_phone: null,
    services: { name_ru: 'Service', duration_min: 30, price_from: 100, price_to: 100 },
    staff: { full_name: 'Staff', email: null, phone: null }, branches: { name: 'Branch', address: null },
    biz: { name: 'Business', tz: 'Asia/Bishkek', slug: 'business', address: null, phones: null, email_notify_to: ['OWNER@example.invalid', 'office@example.invalid'] },
};

/** The service client: no move by the business; booking_cancellation answers `cancelled` (null: not recorded), no WhatsApp limit. */
const cancelAdmin = (cancelled: Record<string, unknown> | null = null) => ({
    rpc: jest.fn(async (name: string) => ({ data: name === 'booking_cancellation' ? cancelled : null, error: null })),
}) as never;

/** When the app was last opened. */
const updated_at = new Date().toISOString();

beforeEach(() => { jest.clearAllMocks(); configureTemplates(); jest.mocked(listPushTokens).mockResolvedValue([]); jest.mocked(listManagerPushRecipients).mockResolvedValue([]); });
function mockParticipants(client: ParticipantData, staff: ParticipantData, owner: ParticipantData) {
    jest.mocked(ParticipantDataService).mockImplementation(() => ({
        getClientData: jest.fn().mockResolvedValue(client), getStaffData: jest.fn().mockResolvedValue(staff), getOwnerData: jest.fn().mockResolvedValue(owner),
    }) as unknown as ParticipantDataService);
}

test('one common recipient policy deduplicates roles/channels and persists full personalized messages', async () => {
    mockParticipants(
        participant({ email: 'CLIENT@example.invalid', notificationEmails: ['client@example.invalid'], telegramId: 123, telegramVerified: true, whatsappPhone: '+996555000111', whatsappVerified: true }),
        participant({ email: 'client@example.invalid', telegramId: 123 }),
        participant({ email: 'owner@example.invalid', telegramId: 456 }),
    );
    const admin = cancelAdmin();
    const plan = await planBookingNotifications(admin, booking, 'confirm');
    expect(ParticipantDataService).toHaveBeenCalledWith(admin, admin, true);
    expect(plan.filter(value => value.channel === 'email')).toHaveLength(3);
    expect(plan.filter(value => value.channel === 'telegram')).toHaveLength(2);
    expect(plan[0].payload.to).toEqual(['client@example.invalid']);
    expect(plan[0].payload.attachments).toEqual([expect.objectContaining({ filename: 'booking.ics', content: expect.any(String) })]);
    expect(plan[1].payload.attachments).toBeUndefined();
    plan.forEach(value => { expect(value.key).toMatch(/^[a-z]+:[a-f0-9]{64}$/); expect(value.key).not.toContain('example.invalid'); });
    expect(JSON.stringify(plan)).not.toContain('Authorization');
});

test.each([[0, 0], [1, 1], [null, 1]])('tariffs: a WhatsApp allowance of %j plans %i WhatsApp messages and every other channel', async (allowance, expected) => {
    mockParticipants(
        participant({ email: 'client@example.invalid', notificationEmails: ['client@example.invalid'], whatsappPhone: '+996555000111', whatsappVerified: true }),
        participant({ email: 'staff@example.invalid', telegramId: 123 }),
        participant({ email: 'owner@example.invalid', telegramId: 456 }),
    );
    const admin = { rpc: jest.fn().mockResolvedValue({ data: allowance, error: null }) };
    const plan = await planBookingNotifications(admin as never, { ...booking, biz: { ...booking.biz as object, id: 'biz-1' } as BookingRow['biz'] }, 'confirm');
    expect(admin.rpc).toHaveBeenCalledWith('business_whatsapp_allowance', { p_biz: 'biz-1' });
    expect(plan.filter(value => value.channel === 'whatsapp')).toHaveLength(expected);
    expect(plan.filter(value => value.channel === 'telegram')).toHaveLength(2);
    expect(plan.filter(value => value.channel === 'email').length).toBeGreaterThan(0);
});

describe('WhatsApp is for the clients it alone reaches: Kelchi pays for every message', () => {
    const over = (values: Partial<ParticipantData> = {}) => participant({ whatsappPhone: '+996 555 000 111', whatsappVerified: true, ...values });
    const channels = async (client: ParticipantData, type: 'confirm' | 'cancel' | 'reminder_24h' | 'reminder_2h') => {
        // The team never gets one, whatever is in its profiles.
        mockParticipants(client, over({ whatsappPhone: '+996555000222' }), over({ whatsappPhone: '+996555000333' }));
        const admin = cancelAdmin();
        const plan = await planBookingNotifications(admin, { ...booking, staff: { full_name: 'Staff', email: null, phone: '+996555000222' },
            biz: { ...booking.biz as object, id: 'biz-1', email_notify_to: [] } as BookingRow['biz'] }, type);
        const counted = jest.mocked((admin as unknown as { rpc: jest.Mock }).rpc).mock.calls.some(([name]) => name === 'business_whatsapp_allowance');
        return { plan: plan.map(({ channel, payload }) => [channel, payload.to ?? payload.chat_id]), counted };
    };

    test.each(['confirm', 'cancel', 'reminder_24h', 'reminder_2h'] as const)('%s: neither the app nor Telegram: WhatsApp, beside the letter', async type => {
        expect((await channels(over({ email: 'client@example.invalid', notificationEmails: ['client@example.invalid'] }), type)).plan)
            .toEqual([['email', ['client@example.invalid']], ['whatsapp', '996555000111']]);
    });

    test.each(['confirm', 'cancel', 'reminder_24h', 'reminder_2h'] as const)('%s: Telegram or the app reaches the client: no WhatsApp, and the month is not even asked for', async type => {
        expect(await channels(over({ telegramId: 5, telegramVerified: true }), type)).toEqual({ plan: [['telegram', 5]], counted: false });
        jest.mocked(listPushTokens).mockResolvedValue([{ user_id: 'client', token: 'ExponentPushToken[client-install-0001]', updated_at: new Date().toISOString() }]);
        expect(await channels(over(), type)).toEqual({ plan: [['push', 'ExponentPushToken[client-install-0001]']], counted: false });
    });

    // The app renews its address at every start. One left from an app that is gone goes on being accepted by Expo, and nobody sees the message.
    test.each([[59, false], [61, true]])('the app last opened %i days ago: the push goes there, WhatsApp beside it = %s', async (days, beside) => {
        const updated_at = new Date(Date.now() - days * 86_400_000).toISOString();
        jest.mocked(listPushTokens).mockResolvedValue([{ user_id: 'client', token: 'ExponentPushToken[client-install-0001]', updated_at }]);
        expect((await channels(over(), 'reminder_24h')).plan).toEqual([['push', 'ExponentPushToken[client-install-0001]'], ...(beside ? [['whatsapp', '996555000111']] : [])]);
        // A second phone in use is enough.
        jest.mocked(listPushTokens).mockResolvedValue([{ user_id: 'client', token: 'ExponentPushToken[client-install-0001]', updated_at },
            { user_id: 'client', token: 'ExponentPushToken[client-install-0002]', updated_at: new Date().toISOString() }]);
        expect((await channels(over(), 'reminder_24h')).plan.map(([channel]) => channel)).toEqual(['push', 'push']);
    });

    test('a channel that is linked but silent reaches nobody: Telegram not confirmed or switched off, the app of somebody else', async () => {
        jest.mocked(listPushTokens).mockResolvedValue([{ user_id: 'staff-user', token: 'ExponentPushToken[staff-install-00001]', updated_at: new Date().toISOString() }]);
        for (const silent of [{ telegramId: 5 }, { telegramId: 5, telegramVerified: true, notifyTelegram: false }]) {
            expect((await channels(over(silent), 'confirm')).plan).toEqual([['whatsapp', '996555000111']]);
        }
    });

    test('a number that is not confirmed, or messages switched off: none', async () => {
        for (const closed of [{ whatsappVerified: false }, { notifyWhatsApp: false }, { whatsappPhone: null }]) {
            expect(await channels(over(closed), 'confirm')).toEqual({ plan: [], counted: false });
        }
    });
});

test('client verification and explicit opt-outs are honored without skipping messages merely because provider config is absent', async () => {
    mockParticipants(
        participant({ email: 'client@example.invalid', notificationEmails: ['client@example.invalid'], notifyEmail: false, telegramId: 123, whatsappPhone: '+996555000111' }),
        participant({ notifyEmail: false, telegramId: 456, notifyTelegram: false, whatsappPhone: '+996555000222', notifyWhatsApp: false }),
        participant({ notifyEmail: false, notifyTelegram: false, notifyWhatsApp: false }),
    );
    const plan = await planBookingNotifications(cancelAdmin(), { ...booking, biz: { ...booking.biz as object, email_notify_to: [] } as BookingRow['biz'] }, 'cancel');
    expect(plan).toEqual([]);
});

test.each(['', '   '])('EMAIL_FROM %j turns e-mail off: no e-mail deliveries are planned, other channels are (R25-13)', async from => {
    jest.mocked(getEmailFrom).mockReturnValueOnce(from);
    mockParticipants(
        participant({ email: 'client@example.invalid', notificationEmails: ['client@example.invalid'], telegramId: 123, telegramVerified: true }),
        participant({ email: 'staff@example.invalid' }), participant({ email: 'owner@example.invalid' }),
    );
    const plan = await planBookingNotifications(cancelAdmin(), booking, 'confirm');
    expect(plan.map(value => value.channel)).toEqual(['telegram']);
});

test('lookup errors cannot be mistaken for an empty completed plan', async () => {
    jest.mocked(ParticipantDataService).mockImplementation(() => ({
        getClientData: jest.fn().mockRejectedValue(new Error('lookup failed')), getStaffData: jest.fn().mockResolvedValue(participant()), getOwnerData: jest.fn().mockResolvedValue(participant()),
    }) as unknown as ParticipantDataService);
    await expect(planBookingNotifications(cancelAdmin(), booking, 'confirm')).rejects.toThrow('lookup failed');
});

test.each([
    ['America/New_York', '01:30', '03:30'],
    ['Asia/Bishkek', '12:30', '13:30'],
    [null, '12:30', '13:30'],
])('business timezone %s controls payload local times across the DST boundary', async (tz, start, end) => {
    mockParticipants(participant({ email: 'client@example.invalid', notificationEmails: ['client@example.invalid'] }), participant(), participant());
    const plan = await planBookingNotifications(cancelAdmin(), { ...booking,
        start_at: '2026-03-08T06:30:00Z', end_at: '2026-03-08T07:30:00Z',
        biz: { ...booking.biz as object, tz } as BookingRow['biz'],
    }, 'confirm');
    expect(plan[0].payload.text).toContain(start);
    expect(plan[0].payload.text).toContain(end);
});

test.each(['', 'Invalid/Zone', undefined])('missing/invalid business timezone %j cannot silently use server timezone', async tz => {
    mockParticipants(participant(), participant(), participant());
    await expect(prepareBookingNotificationContext(new ParticipantDataService({} as never, {} as never), {
        ...booking, biz: { ...booking.biz as object, tz } as BookingRow['biz'],
    })).rejects.toThrow(/NOTIFICATION_TIMEZONE/);
});

describe('WhatsApp booking messages are approved templates (R25-07)', () => {
    const whatsappClient = () => participant({ email: 'client@example.invalid', notificationEmails: ['client@example.invalid'], whatsappPhone: '+996 555 000 111', whatsappVerified: true });

    test('confirm becomes a template message with five body parameters in the documented order', async () => {
        mockParticipants(whatsappClient(), participant(), participant());
        const plan = await planBookingNotifications(cancelAdmin(), booking, 'confirm');
        const whatsapp = plan.filter(value => value.channel === 'whatsapp');
        expect(whatsapp).toHaveLength(1);
        expect(whatsapp[0].payload).toEqual({
            messaging_product: 'whatsapp', recipient_type: 'individual', to: '996555000111', type: 'template',
            template: { name: 'kezek_booking_confirmed', language: { code: 'ru' }, components: [{ type: 'body', parameters: [
                { type: 'text', text: 'Business' }, { type: 'text', text: 'Service' }, { type: 'text', text: 'Staff' },
                { type: 'text', text: '01.01.2035 16:00' }, { type: 'text', text: 'https://example.invalid/booking/booking' },
            ] }] },
        });
        expect(JSON.stringify(whatsapp[0].payload)).not.toContain('"text":{');
    });

    test('cancel uses the cancelled template; parameters never carry line breaks or tabs', async () => {
        mockParticipants(whatsappClient(), participant(), participant());
        const plan = await planBookingNotifications(cancelAdmin(), { ...booking, status: 'cancelled',
            biz: { ...booking.biz as object, name: 'Multi\nline\tname    here' } as BookingRow['biz'] }, 'cancel');
        const template = plan.find(value => value.channel === 'whatsapp')!.payload.template as { name: string; components: { parameters: { text: string }[] }[] };
        expect(template.name).toBe('kezek_booking_cancelled');
        expect(template.components[0].parameters[0].text).toBe('Multi line name here');
    });

    test.each(['confirm', 'cancel', 'reminder_24h'] as const)('no configured template for %s plans no WhatsApp delivery and does not fail', async type => {
        configureTemplates({});
        mockParticipants(whatsappClient(), participant(), participant());
        const plan = await planBookingNotifications(cancelAdmin(), booking, type);
        expect(plan.map(value => value.channel)).not.toContain('whatsapp');
        expect(plan.map(value => value.channel)).toContain('email');
    });

    test('a hold has no template, so no WhatsApp message', async () => {
        mockParticipants(whatsappClient(), participant(), participant());
        const plan = await planBookingNotifications(cancelAdmin(), { ...booking, status: 'hold' }, 'hold');
        expect(plan.map(value => value.channel)).not.toContain('whatsapp');
    });

    test('a ky recipient gets the ky translation when its language code is set, otherwise the default one in Russian', async () => {
        mockParticipants({ ...whatsappClient(), locale: 'ky' }, participant(), participant());
        configureTemplates(TEMPLATES, { ky: 'ky_KG' });
        let template = (await planBookingNotifications(cancelAdmin(), booking, 'confirm')).find(value => value.channel === 'whatsapp')!.payload.template as Record<string, unknown>;
        expect(template.language).toEqual({ code: 'ky_KG' });
        configureTemplates(TEMPLATES, {});
        template = (await planBookingNotifications(cancelAdmin(), booking, 'confirm')).find(value => value.channel === 'whatsapp')!.payload.template as Record<string, unknown>;
        expect(template.language).toEqual({ code: 'ru' });
    });
});

describe('reminders before the visit', () => {
    test.each(['reminder_24h', 'reminder_2h'] as const)('%s goes to the client only, on every client channel, without calendar file', async type => {
        const staffData = jest.fn(); const ownerData = jest.fn();
        jest.mocked(ParticipantDataService).mockImplementation(() => ({
            getClientData: jest.fn().mockResolvedValue(participant({ email: 'client@example.invalid', notificationEmails: ['client@example.invalid'], telegramId: 123, telegramVerified: true, locale: 'en' })),
            getStaffData: staffData, getOwnerData: ownerData,
        }) as unknown as ParticipantDataService);
        const plan = await planBookingNotifications(cancelAdmin(), booking, type);
        expect(staffData).not.toHaveBeenCalled(); expect(ownerData).not.toHaveBeenCalled();
        expect(plan.map(value => value.channel)).toEqual(['email', 'telegram']);
        expect(plan[0].payload).toEqual(expect.objectContaining({ to: ['client@example.invalid'], subject: 'Kelchi: Booking reminder' }));
        expect(plan[0].payload.attachments).toBeUndefined();
        expect(plan[0].payload.reply_to).toBeUndefined();
        expect(plan[1].payload.text).toContain('Booking reminder');
        expect(plan[1].payload.reply_markup).toEqual({ inline_keyboard: [
            [{ text: 'Move it', callback_data: expect.stringMatching(/^kb2:m:/) }], [{ text: 'Cancel the booking', callback_data: expect.stringMatching(/^kb2:c:/) }],
        ] });
    });

    test('over WhatsApp a reminder has a template of its own', async () => {
        mockParticipants(participant({ whatsappPhone: '+996555000111', whatsappVerified: true }), participant(), participant());
        const [message, ...more] = await planBookingNotifications(cancelAdmin(), booking, 'reminder_2h');
        expect([(message.payload.template as { name: string }).name, more]).toEqual(['kezek_booking_reminder', []]);
    });

    test('a pending booking has no move button; other messages have no buttons', async () => {
        mockParticipants(participant({ telegramId: 123, telegramVerified: true }), participant(), participant());
        const telegram = async (row: BookingRow, type: 'reminder_2h' | 'confirm') => (await planBookingNotifications(cancelAdmin(), row, type)).find(value => value.channel === 'telegram')!.payload;
        expect(((await telegram({ ...booking, status: 'hold' }, 'reminder_2h')).reply_markup as { inline_keyboard: unknown[] }).inline_keyboard).toHaveLength(1);
        expect(await telegram(booking, 'confirm')).not.toHaveProperty('reply_markup');
    });

    test('client opt-outs (notify_email / notify_whatsapp / notify_telegram) leave a reminder with no deliveries', async () => {
        mockParticipants(participant({ email: 'client@example.invalid', notificationEmails: ['client@example.invalid'], notifyEmail: false, telegramId: 123, telegramVerified: true, notifyTelegram: false,
            whatsappPhone: '+996555000111', whatsappVerified: true, notifyWhatsApp: false }), participant(), participant());
        expect(await planBookingNotifications(cancelAdmin(), booking, 'reminder_2h')).toEqual([]);
    });
});

describe('push notifications to the app', () => {
    const CLIENT_TOKEN = 'ExponentPushToken[client-install-0001]';
    const STAFF_TOKEN = 'ExponentPushToken[staff-install-00001]';
    const bookingWithStaffAccount: BookingRow = { ...booking, staff: { full_name: 'Staff', email: null, phone: null, user_id: 'staff-user' } };

    test('confirm goes to every client install and the master\'s linked account, each in its language, with the booking in data', async () => {
        mockParticipants(participant({ locale: 'en' }), participant({ locale: 'ky' }), participant());
        jest.mocked(listPushTokens).mockResolvedValue([
            { user_id: 'client', token: CLIENT_TOKEN, updated_at }, { user_id: 'staff-user', token: STAFF_TOKEN, updated_at },
        ]);
        const admin = cancelAdmin();
        const plan = (await planBookingNotifications(admin, bookingWithStaffAccount, 'confirm')).filter(value => value.channel === 'push');
        expect(listPushTokens).toHaveBeenCalledWith(admin, ['client', 'staff-user']);
        expect(plan.map(value => value.payload.to)).toEqual([CLIENT_TOKEN, STAFF_TOKEN]);
        expect(plan[0].payload).toEqual(expect.objectContaining({
            title: 'Booking confirmed', data: { bookingId: 'booking', type: 'confirm' }, sound: 'default', channelId: 'default',
        }));
        expect(plan[0].payload.body).toBe('Business · Service · Staff · 1 Jan 2035, 16:00');
        expect(plan[1].payload.title).not.toBe('Booking confirmed');
        plan.forEach(value => { expect(value.key).toMatch(/^push:[a-f0-9]{64}$/); expect(value.key).not.toContain('install'); });
    });

    test.each(['reminder_24h', 'reminder_2h'] as const)('%s goes to the client\'s installs only', async type => {
        mockParticipants(participant(), participant(), participant());
        jest.mocked(listPushTokens).mockResolvedValue([{ user_id: 'client', token: CLIENT_TOKEN, updated_at }]);
        const plan = (await planBookingNotifications(cancelAdmin(), bookingWithStaffAccount, type)).filter(value => value.channel === 'push');
        expect(listPushTokens).toHaveBeenCalledWith(expect.anything(), ['client']);
        expect(plan).toHaveLength(1);
        expect(plan[0].payload.data).toEqual({ bookingId: 'booking', type });
    });

    test('one install shared by client and master gets one message; a guest booking without accounts reads no tokens', async () => {
        mockParticipants(participant(), participant(), participant());
        jest.mocked(listPushTokens).mockResolvedValue([{ user_id: 'client', token: CLIENT_TOKEN, updated_at }]);
        const self = { ...bookingWithStaffAccount, staff: { full_name: 'Staff', email: null, phone: null, user_id: 'client' } };
        expect((await planBookingNotifications(cancelAdmin(), self, 'cancel')).filter(value => value.channel === 'push')).toHaveLength(1);
        jest.mocked(listPushTokens).mockClear();
        await planBookingNotifications(cancelAdmin(), { ...booking, client_id: null }, 'confirm');
        expect(listPushTokens).not.toHaveBeenCalled();
    });

    test('a hold is not pushed and reads no tokens', async () => {
        mockParticipants(participant(), participant(), participant());
        const plan = await planBookingNotifications(cancelAdmin(), { ...bookingWithStaffAccount, status: 'hold' }, 'hold');
        expect(plan.filter(value => value.channel === 'push')).toEqual([]);
        expect(listPushTokens).not.toHaveBeenCalled();
    });

    test('a token read failure fails preparation instead of planning no push', async () => {
        mockParticipants(participant(), participant(), participant());
        jest.mocked(listPushTokens).mockRejectedValue(new Error('PUSH_TOKEN_LIST_FAILED'));
        await expect(planBookingNotifications(cancelAdmin(), booking, 'confirm')).rejects.toThrow('PUSH_TOKEN_LIST_FAILED');
    });

    describe('owner and business managers (O2)', () => {
        const OWNER_TOKEN = 'ExponentPushToken[owner-install-00001]';
        const MANAGER_TOKEN = 'ExponentPushToken[manager-install-0001]';
        const managed: BookingRow = { ...bookingWithStaffAccount,
            biz: { ...booking.biz as object, id: 'biz-1', owner_id: 'owner-user' } as BookingRow['biz'] };

        test.each(['confirm', 'cancel'] as const)('%s also goes to the owner and every manager install, each in its language', async type => {
            mockParticipants(participant({ locale: 'en' }), participant(), participant());
            jest.mocked(listManagerPushRecipients).mockResolvedValue([
                { userId: 'owner-user', locale: 'ky' }, { userId: 'manager-user', locale: 'en' },
            ]);
            jest.mocked(listPushTokens).mockResolvedValue([
                { user_id: 'client', token: CLIENT_TOKEN, updated_at }, { user_id: 'owner-user', token: OWNER_TOKEN, updated_at }, { user_id: 'manager-user', token: MANAGER_TOKEN, updated_at },
            ]);
            const admin = cancelAdmin();
            const plan = (await planBookingNotifications(admin, managed, type)).filter(value => value.channel === 'push');
            expect(listManagerPushRecipients).toHaveBeenCalledWith(admin, 'biz-1', 'owner-user');
            expect(listPushTokens).toHaveBeenCalledWith(admin, ['client', 'staff-user', 'owner-user', 'manager-user']);
            expect(plan.map(value => value.payload.to)).toEqual([CLIENT_TOKEN, OWNER_TOKEN, MANAGER_TOKEN]);
            expect(plan[2].payload.title).toBe(type === 'confirm' ? 'Booking confirmed' : plan[0].payload.title);
            expect(plan[1].payload.title).not.toBe(plan[2].payload.title);
            expect(plan[1].payload.data).toEqual({ bookingId: 'booking', type });
        });

        test('an install shared by the master and a manager (or the owner booking himself) gets one message', async () => {
            mockParticipants(participant(), participant(), participant());
            jest.mocked(listManagerPushRecipients).mockResolvedValue([{ userId: 'staff-user', locale: 'ru' }, { userId: 'client', locale: 'ru' }]);
            jest.mocked(listPushTokens).mockResolvedValue([{ user_id: 'client', token: CLIENT_TOKEN, updated_at }, { user_id: 'staff-user', token: STAFF_TOKEN, updated_at }]);
            const plan = (await planBookingNotifications(cancelAdmin(), managed, 'confirm')).filter(value => value.channel === 'push');
            expect(plan.map(value => value.payload.to)).toEqual([CLIENT_TOKEN, STAFF_TOKEN]);
        });

        test.each(['reminder_24h', 'reminder_2h', 'hold'] as const)('%s does not look up managers', async type => {
            mockParticipants(participant(), participant(), participant());
            await planBookingNotifications(cancelAdmin(), { ...managed, status: type === 'hold' ? 'hold' : 'confirmed' }, type);
            expect(listManagerPushRecipients).not.toHaveBeenCalled();
        });

        test('a manager lookup failure fails preparation instead of dropping the managers', async () => {
            mockParticipants(participant(), participant(), participant());
            jest.mocked(listManagerPushRecipients).mockRejectedValue(new Error('BUSINESS_ACCESS_READ_FAILED: user_roles'));
            await expect(planBookingNotifications(cancelAdmin(), managed, 'cancel')).rejects.toThrow('BUSINESS_ACCESS_READ_FAILED');
        });
    });
});

describe('client e-mail goes only to verified addresses (security package 3A)', () => {
    const office = { ...booking, biz: { ...booking.biz as object, email_notify_to: [] } as BookingRow['biz'] };

    test('a guest booking mails nobody at the typed client_email; the salon still sees it in its letter', async () => {
        const guest: BookingRow = { ...office, client_id: null, client_email: 'stranger@example.invalid' };
        // ParticipantDataService puts the typed address into email for the salon's text only.
        mockParticipants(participant({ email: 'stranger@example.invalid' }), participant({ email: 'staff@example.invalid' }), participant());
        const plan = await planBookingNotifications(cancelAdmin(), guest, 'confirm');
        const emails = plan.filter(value => value.channel === 'email');
        expect(emails.map(value => value.payload.to)).toEqual([['staff@example.invalid']]);
        expect(String(emails[0].payload.text)).toContain('stranger@example.invalid');
    });

    test('an account e-mail that is not a verified notification address gets no booking letter or reminder', async () => {
        mockParticipants(participant({ email: 'unconfirmed@example.invalid', notificationEmails: [] }), participant(), participant());
        for (const type of ['confirm', 'reminder_24h'] as const) {
            const plan = await planBookingNotifications(cancelAdmin(), office, type);
            expect(plan.filter(value => value.channel === 'email')).toEqual([]);
        }
    });

    test('every verified, enabled address of the client is mailed', async () => {
        mockParticipants(participant({ email: 'a@example.invalid', notificationEmails: ['a@example.invalid', 'b@example.invalid'] }), participant(), participant());
        const plan = await planBookingNotifications(cancelAdmin(), office, 'confirm');
        expect(plan.filter(value => value.channel === 'email').map(value => value.payload.to)).toEqual([['a@example.invalid'], ['b@example.invalid']]);
    });
});

describe('a cancellation by the business (docs/BOOKING_CANCELLATION.md)', () => {
    const byManager = { actor_id: 'manager-user', actor_role: 'manager', actor_name: 'Айгуль', via: 'cabinet', reason_code: 'master_unavailable', reason_text: null, biz_slug: 'salon' };
    const managed: BookingRow = { ...booking, status: 'cancelled', staff: { full_name: 'Staff', email: null, phone: null, user_id: 'staff-user' },
        biz: { ...booking.biz as object, id: 'biz-1', owner_id: 'owner-user', email_notify_to: ['office@example.invalid'] } as BookingRow['biz'] };
    const everyone = () => {
        mockParticipants(
            participant({ email: 'client@example.invalid', notificationEmails: ['client@example.invalid'], telegramId: 1, telegramVerified: true }),
            participant({ email: 'staff@example.invalid', telegramId: 2 }), participant({ email: 'owner@example.invalid', telegramId: 3 }));
        jest.mocked(listManagerPushRecipients).mockResolvedValue([{ userId: 'owner-user', locale: 'ru' }, { userId: 'manager-user', locale: 'ru' }]);
        jest.mocked(listPushTokens).mockImplementation(async (_admin, ids) => ids.map(id => ({ user_id: id as string, token: `token-${id}`, updated_at })) as never);
    };
    const bodyFor = (plan: Awaited<ReturnType<typeof planBookingNotifications>>, channel: string, to: unknown) => JSON.stringify(plan.find(value =>
        value.channel === channel && JSON.stringify(value.payload.to ?? value.payload.chat_id) === JSON.stringify(to))!.payload);

    test('the client learns the reason and where to book again, never who; the team learns who and why', async () => {
        everyone();
        const plan = await planBookingNotifications(cancelAdmin(byManager), managed, 'cancel');
        for (const message of [bodyFor(plan, 'email', ['client@example.invalid']), bodyFor(plan, 'telegram', 1)]) {
            expect(message).toContain('Салон отменил запись');
            expect(message).toContain('Мастер не сможет принять');
            expect(message).toContain('https://example.invalid/b/salon');
            expect(message).not.toContain('Айгуль');
        }
        expect(bodyFor(plan, 'push', 'token-client')).toContain('Причина: Мастер не сможет принять');
        for (const message of [bodyFor(plan, 'email', ['office@example.invalid']), bodyFor(plan, 'telegram', 2), bodyFor(plan, 'telegram', 3), bodyFor(plan, 'push', 'token-owner-user')]) {
            // An event written before the role manager was retired reads as the administrator.
            expect(message).toContain('Айгуль, администратор');
            expect(message).toContain('Мастер не сможет принять');
            expect(message).not.toContain('/b/salon');
        }
        // The manager who cancelled is not told about it.
        expect(plan.some(value => value.payload.to === 'token-manager-user')).toBe(false);
    });

    test('the owner who cancels gets no own message in any channel; the business address still does', async () => {
        everyone();
        const plan = await planBookingNotifications(cancelAdmin({ ...byManager, actor_id: 'owner-user', actor_role: 'owner', actor_name: null }), managed, 'cancel');
        const targets = plan.map(value => JSON.stringify(value.payload.to ?? value.payload.chat_id));
        expect(targets).not.toContain('["owner@example.invalid"]');
        expect(targets).not.toContain('3');
        expect(targets).not.toContain('"token-owner-user"');
        expect(targets).toEqual(expect.arrayContaining(['["office@example.invalid"]', '["staff@example.invalid"]', '2', '"token-manager-user"']));
    });

    test('a failed read of the cancellation fails preparation: the message is planned again later, not without its reason', async () => {
        everyone();
        const failure = { message: 'timeout' };
        await expect(planBookingNotifications({ rpc: jest.fn().mockResolvedValue({ data: null, error: failure }) } as never, managed, 'cancel')).rejects.toBe(failure);
    });
});

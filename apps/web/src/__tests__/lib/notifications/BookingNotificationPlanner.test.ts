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

/** Who gets what: the channel and the address of every message. */
const targets = (plan: Awaited<ReturnType<typeof planBookingNotifications>>) => plan.map(({ channel, payload }) => [channel, [payload.to ?? payload.chat_id].flat()[0]]);

describe('one message a person (owner decision of 1 January 2027)', () => {
    const [CLIENT, STAFF, OWNER] = ['client', 'staff-user', 'owner-user'];
    const linked: BookingRow = { ...booking, staff: { full_name: 'Staff', email: null, phone: null, user_id: STAFF },
        biz: { ...booking.biz as object, id: 'biz-1', owner_id: OWNER, email_notify_to: [] } as BookingRow['biz'] };
    const install = (user_id: string, days = 0) => ({ user_id, token: `token-${user_id}`, updated_at: new Date(Date.now() - days * 86_400_000).toISOString() });
    const mail = (name: string, values: Partial<ParticipantData> = {}) => participant({ email: `${name}@example.invalid`, notificationEmails: [`${name}@example.invalid`], ...values });

    test('letters when there is nothing else: one an address, the client with the calendar file; the office address the business listed has its own', async () => {
        mockParticipants(participant({ email: 'CLIENT@example.invalid', notificationEmails: ['client@example.invalid'] }), participant({ email: 'client@example.invalid' }), participant({ email: 'owner@example.invalid' }));
        const admin = cancelAdmin();
        const plan = await planBookingNotifications(admin, booking, 'confirm');
        expect(ParticipantDataService).toHaveBeenCalledWith(admin, admin, true);
        expect(targets(plan)).toEqual([['email', 'client@example.invalid'], ['email', 'owner@example.invalid'], ['email', 'office@example.invalid']]);
        expect(plan[0].payload.attachments).toEqual([expect.objectContaining({ filename: 'booking.ics', content: expect.any(String) })]);
        expect(plan[1].payload.attachments).toBeUndefined();
        plan.forEach(value => { expect(value.key).toMatch(/^[a-z]+:[a-f0-9]{64}$/); expect(value.key).not.toContain('example.invalid'); });
        expect(JSON.stringify(plan)).not.toContain('Authorization');
    });

    test('Telegram takes the place of the letter and of the app; a chat two of them share gets one message, and no letter follows it', async () => {
        mockParticipants(mail('client', { telegramId: 123, telegramVerified: true }), mail('staff', { telegramId: 123 }), mail('owner', { telegramId: 456 }));
        jest.mocked(listManagerPushRecipients).mockResolvedValue([{ userId: OWNER, locale: 'ru' }, { userId: 'co-owner', locale: 'ru' }]);
        jest.mocked(listPushTokens).mockImplementation(async (_admin, ids) => ids.map(id => install(id as string)) as never);
        for (const type of ['confirm', 'cancel'] as const) {
            // A co-owner is told by the app only, as before.
            expect(targets(await planBookingNotifications(cancelAdmin(), linked, type))).toEqual([['telegram', 123], ['telegram', 456], ['push', 'token-co-owner']]);
            // The office address is nobody's in particular; the owner's own among the listed ones is the owner's.
            expect(targets(await planBookingNotifications(cancelAdmin(), { ...linked, biz: { ...linked.biz as object, email_notify_to: ['OWNER@example.invalid', 'office@example.invalid'] } as BookingRow['biz'] }, type)).slice(3))
                .toEqual([['email', 'office@example.invalid']]);
        }
    });

    test('the app takes the place of the letter while it is in use; one not opened for two months gets the push, and the letter goes as well', async () => {
        mockParticipants(mail('client'), mail('staff'), mail('owner'));
        jest.mocked(listManagerPushRecipients).mockResolvedValue([{ userId: OWNER, locale: 'ru' }]);
        jest.mocked(listPushTokens).mockResolvedValue([install(CLIENT), install(STAFF, 61), install(OWNER, 59)]);
        expect(targets(await planBookingNotifications(cancelAdmin(), linked, 'confirm')))
            .toEqual([['push', 'token-client'], ['push', 'token-staff-user'], ['push', 'token-owner-user'], ['email', 'staff@example.invalid']]);
        // A pending booking is not pushed, so the app tells nobody about it.
        expect(targets(await planBookingNotifications(cancelAdmin(), { ...linked, status: 'hold' }, 'hold')))
            .toEqual([['email', 'client@example.invalid'], ['email', 'staff@example.invalid'], ['email', 'owner@example.invalid']]);
    });

    test('an owner who wrote their own address on the card of a master reads the booking once', async () => {
        mockParticipants(participant(), participant({ email: 'Owner@example.invalid' }), mail('owner', { telegramId: 456 }));
        const plan = await planBookingNotifications(cancelAdmin(), { ...linked, staff: { full_name: 'Staff', email: 'Owner@example.invalid', phone: null, user_id: null } }, 'confirm');
        expect(targets(plan)).toEqual([['telegram', 456]]);
    });

    // The other way round: the master reads the booking in Telegram or in the app, and the address on their card is somebody else's.
    test.each(['telegram', 'the app'])('the address on the card of a master told by %s takes no letter away from the owner, nor from the mailbox of the business', async channel => {
        const inTelegram = channel === 'telegram';
        const master = (email: string) => participant({ email, ...(inTelegram ? { telegramId: 5, telegramVerified: true } : {}) });
        jest.mocked(listPushTokens).mockResolvedValue(inTelegram ? [] : [install(STAFF)]);
        const first = inTelegram ? ['telegram', 5] : ['push', 'token-staff-user'];
        mockParticipants(participant(), master('owner@example.invalid'), mail('owner'));
        for (const type of ['confirm', 'cancel'] as const) {
            expect(targets(await planBookingNotifications(cancelAdmin(), linked, type))).toEqual([first, ['email', 'owner@example.invalid']]);
        }
        mockParticipants(participant(), master('office@example.invalid'), mail('owner', { telegramId: 456 }));
        const plan = await planBookingNotifications(cancelAdmin(), { ...linked, biz: { ...linked.biz as object, email_notify_to: ['office@example.invalid'] } as BookingRow['biz'] }, 'confirm');
        expect(targets(plan)).toEqual(inTelegram ? [first, ['telegram', 456], ['email', 'office@example.invalid']] : [['telegram', 456], first, ['email', 'office@example.invalid']]);
        // An address the master proved is the master's.
        mockParticipants(participant(), { ...master('staff@example.invalid'), notificationEmails: ['staff@example.invalid'] }, mail('owner'));
        expect(targets(await planBookingNotifications(cancelAdmin(), linked, 'confirm'))).toEqual([first, ['email', 'owner@example.invalid']]);
    });

    test('whoever cancelled reads nothing about it, under any of the roles their address is listed for; everybody else does', async () => {
        const by = (actor_id: string) => cancelAdmin({ by: 'business', actor_id, actor_role: 'owner', actor_name: 'Айбек', reason_code: 'master_unavailable', reason_text: null });
        const listed = { ...linked, biz: { ...linked.biz as object, email_notify_to: ['owner@example.invalid', 'office@example.invalid'] } as BookingRow['biz'] };
        mockParticipants(mail('client'), participant({ email: 'owner@example.invalid' }), mail('owner'));
        // The master did it, and their card has the address of the owner.
        expect(targets(await planBookingNotifications(by(STAFF), listed, 'cancel'))).toEqual([['email', 'client@example.invalid'], ['email', 'owner@example.invalid'], ['email', 'office@example.invalid']]);
        expect(targets(await planBookingNotifications(by(OWNER), listed, 'cancel'))).toEqual([['email', 'client@example.invalid'], ['email', 'office@example.invalid']]);
    });

    test('a client cannot silence the owner: an address that is only typed into a profile takes no letter away', async () => {
        mockParticipants(participant({ email: 'owner@example.invalid', notificationEmails: [], telegramId: 123, telegramVerified: true }), participant(), mail('owner'));
        expect(targets(await planBookingNotifications(cancelAdmin(), linked, 'confirm'))).toEqual([['telegram', 123], ['email', 'owner@example.invalid']]);
    });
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

    test.each(['confirm', 'cancel', 'reminder_24h', 'reminder_2h'] as const)('%s: neither the app nor Telegram: WhatsApp, with the letter beside it until WhatsApp proves that it delivers', async type => {
        expect((await channels(over({ email: 'client@example.invalid', notificationEmails: ['client@example.invalid'] }), type)).plan)
            .toEqual([['whatsapp', '996555000111'], ['email', ['client@example.invalid']]]);
    });

    // Without a card in Meta's account every message is taken and then refused (131042): a client told by WhatsApp alone would hear nothing.
    test.each([
        ['the last message has reached somebody', 'sent', null, false],
        ['the last one was refused afterwards', 'failed', null, true],
        ['nothing was sent for two weeks', null, null, true],
        ['the last one to this very number was refused', 'sent', 'failed', true],
        ['it cannot be read', new Error('offline'), null, true],
    ] as const)('WhatsApp takes the place of the letter only when it delivers: %s', async (_name, last, own, letter) => {
        const asked: string[][] = [];
        const from = () => {
            const filters: string[] = [];
            const step = (name: string) => (...values: unknown[]) => { filters.push([name, ...values.slice(0, 2)].join(' ')); return query; };
            const query: Record<string, unknown> = { select: step('select'), eq: step('eq'), not: step('not'), gte: step('gte'), lte: step('lte'), order: step('order'), limit: step('limit'),
                then: (done: (value: unknown) => unknown) => {
                    asked.push(filters);
                    const status = filters.some(value => value.startsWith('eq delivery_key whatsapp:')) ? own : last;
                    return Promise.resolve(status instanceof Error ? { data: null, error: status } : { data: status ? [{ status }] : [], error: null }).then(done);
                } };
            return query;
        };
        mockParticipants(over({ notificationEmails: ['client@example.invalid'] }), participant(), participant());
        const plan = await planBookingNotifications({ ...cancelAdmin() as object, from } as never, { ...booking, biz: { ...booking.biz as object, email_notify_to: [] } as BookingRow['biz'] }, 'reminder_24h');
        expect(targets(plan)).toEqual([['whatsapp', '996555000111'], ...(letter ? [['email', 'client@example.invalid']] : [])]);
        // Only messages Meta took, and only those it has had time to answer for.
        expect(asked).toHaveLength(2);
        asked.forEach(filters => expect(filters).toEqual(expect.arrayContaining(['eq channel whatsapp', 'not provider_id is', 'order sent_at [object Object]', 'limit 1'])));
        const until = asked.map(filters => Date.now() - Date.parse(filters.find(value => value.startsWith('lte sent_at'))!.slice('lte sent_at '.length)));
        expect(Math.max(...until)).toBeGreaterThan(4 * 60_000);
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
    test.each(['reminder_24h', 'reminder_2h'] as const)('%s goes to the client only: Telegram with its buttons, else a letter without the calendar file', async type => {
        const staffData = jest.fn(); const ownerData = jest.fn();
        const remind = (values: Partial<ParticipantData>) => {
            jest.mocked(ParticipantDataService).mockImplementation(() => ({
                getClientData: jest.fn().mockResolvedValue(participant({ email: 'client@example.invalid', notificationEmails: ['client@example.invalid'], locale: 'en', ...values })),
                getStaffData: staffData, getOwnerData: ownerData,
            }) as unknown as ParticipantDataService);
            return planBookingNotifications(cancelAdmin(), booking, type);
        };
        const [letter, ...noMore] = await remind({});
        expect([letter.channel, noMore]).toEqual(['email', []]);
        expect(letter.payload).toEqual(expect.objectContaining({ to: ['client@example.invalid'], subject: 'Kelchi: Booking reminder' }));
        expect(letter.payload.attachments).toBeUndefined();
        expect(letter.payload.reply_to).toBeUndefined();
        const [message, ...more] = await remind({ telegramId: 123, telegramVerified: true });
        expect([message.channel, more]).toEqual(['telegram', []]);
        expect(message.payload.text).toContain('Booking reminder');
        expect(message.payload.reply_markup).toEqual({ inline_keyboard: [
            [{ text: 'Move it', callback_data: expect.stringMatching(/^kb2:m:/) }], [{ text: 'Cancel the booking', callback_data: expect.stringMatching(/^kb2:c:/) }],
        ] });
        expect(staffData).not.toHaveBeenCalled(); expect(ownerData).not.toHaveBeenCalled();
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
    /** Everybody is reached the same way; the manager who is neither the owner nor the master only by the app. */
    const everyone = (by: 'telegram' | 'push' | 'email' = 'telegram') => {
        const chat = (telegramId: number) => by === 'telegram' ? { telegramId, telegramVerified: true } : {};
        mockParticipants(
            participant({ email: 'client@example.invalid', notificationEmails: ['client@example.invalid'], ...chat(1) }),
            participant({ email: 'staff@example.invalid', ...chat(2) }), participant({ email: 'owner@example.invalid', ...chat(3) }));
        jest.mocked(listManagerPushRecipients).mockResolvedValue([{ userId: 'owner-user', locale: 'ru' }, { userId: 'manager-user', locale: 'ru' }]);
        jest.mocked(listPushTokens).mockImplementation(async (_admin, ids) =>
            ids.filter(id => by !== 'email' || id === 'manager-user').map(id => ({ user_id: id as string, token: `token-${id}`, updated_at })) as never);
    };
    const bodyFor = (plan: Awaited<ReturnType<typeof planBookingNotifications>>, channel: string, to: unknown) => JSON.stringify(plan.find(value =>
        value.channel === channel && JSON.stringify(value.payload.to ?? value.payload.chat_id) === JSON.stringify(to))!.payload);

    test('the client learns the reason and where to book again, never who; the team learns who and why', async () => {
        const cancelled = async (by: 'telegram' | 'push' | 'email') => { everyone(by); return planBookingNotifications(cancelAdmin(byManager), managed, 'cancel'); };
        const [chats, pushes, letters] = [await cancelled('telegram'), await cancelled('push'), await cancelled('email')];
        for (const message of [bodyFor(letters, 'email', ['client@example.invalid']), bodyFor(chats, 'telegram', 1)]) {
            expect(message).toContain('Салон отменил запись');
            expect(message).toContain('Мастер не сможет принять');
            expect(message).toContain('https://example.invalid/b/salon');
            expect(message).not.toContain('Айгуль');
        }
        expect(bodyFor(pushes, 'push', 'token-client')).toContain('Причина: Мастер не сможет принять');
        for (const message of [bodyFor(letters, 'email', ['office@example.invalid']), bodyFor(chats, 'telegram', 2), bodyFor(chats, 'telegram', 3), bodyFor(pushes, 'push', 'token-owner-user')]) {
            // An event written before the role manager was retired reads as the administrator.
            expect(message).toContain('Айгуль, администратор');
            expect(message).toContain('Мастер не сможет принять');
            expect(message).not.toContain('/b/salon');
        }
        // The manager who cancelled is not told about it.
        for (const plan of [chats, pushes, letters]) expect(plan.some(value => value.payload.to === 'token-manager-user')).toBe(false);
    });

    test.each([
        ['telegram', [['telegram', 1], ['telegram', 2], ['push', 'token-manager-user'], ['email', 'office@example.invalid']]],
        ['push', [['push', 'token-client'], ['push', 'token-staff-user'], ['push', 'token-manager-user'], ['email', 'office@example.invalid']]],
        ['email', [['push', 'token-manager-user'], ['email', 'client@example.invalid'], ['email', 'staff@example.invalid'], ['email', 'office@example.invalid']]],
    ] as const)('the owner who cancels gets no own message by %s; the business address still does', async (by, expected) => {
        everyone(by);
        const plan = await planBookingNotifications(cancelAdmin({ ...byManager, actor_id: 'owner-user', actor_role: 'owner', actor_name: null }), managed, 'cancel');
        expect(targets(plan)).toEqual(expected);
    });

    test('a failed read of the cancellation fails preparation: the message is planned again later, not without its reason', async () => {
        everyone();
        const failure = { message: 'timeout' };
        await expect(planBookingNotifications({ rpc: jest.fn().mockResolvedValue({ data: null, error: failure }) } as never, managed, 'cancel')).rejects.toBe(failure);
    });
});

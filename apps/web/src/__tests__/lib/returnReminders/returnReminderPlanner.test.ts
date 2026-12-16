/**
 * Return reminders, delivery (CONTRACT §3B «Texts», «Channels»): the period in words, the texts in ru/ky/en, the
 * strict shape of return_reminder_check, the token and its link, the planner's one channel (push → Telegram →
 * WhatsApp with its template and quota → none; a guest only WhatsApp; no e-mail) and the mappers.
 */
import { getWhatsAppBookingTemplateLanguage, getWhatsAppReturnReminderTemplateName } from '@/lib/env';
import { ParticipantDataService } from '@/lib/notifications/ParticipantDataService';
import { OutboxStoreError, parseReturnReminderCheck } from '@/lib/notifications/outboxStore';
import { planReturnReminder } from '@/lib/notifications/returnReminderPlanner';
import type { BookingRow, ParticipantData } from '@/lib/notifications/types';
import { listPushTokens } from '@/lib/pushTokens';
import { formatReturnPeriod, returnReminderTexts } from '@/lib/returnReminders/returnReminderText';
import {
    createReturnReminderToken, hashReturnReminderToken, returnReminderLink, RETURN_REMINDER_TOKEN_PATTERN,
} from '@/lib/returnReminders/returnReminderToken';
import {
    mapReturnReminderOptOut, mapReturnReminderPage, mapReturnReminderSettings, mapReturnReminderStats,
    mapServiceGroupReturnReminder, mapServiceReturnReminder, ReturnReminderShapeError,
} from '@/lib/returnReminders/returnRemindersMappers';

jest.mock('@/lib/notifications/ParticipantDataService');
jest.mock('@/lib/pushTokens', () => ({ listPushTokens: jest.fn() }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/env', () => ({
    getSiteOrigin: () => 'https://example.invalid',
    getWhatsAppReturnReminderTemplateName: jest.fn(() => ''),
    getWhatsAppBookingTemplateLanguage: jest.fn(),
    getWhatsAppBookingTemplateName: jest.fn(() => ''),
}));

describe('formatReturnPeriod (CONTRACT §3B: <14 days, whole weeks up to 63, months from 60, else weeks)', () => {
    test.each([
        [1, '1 день', '1 күн', '1 day'],
        [7, '7 дней', '7 күн', '7 days'],
        [13, '13 дней', '13 күн', '13 days'],
        [14, '2 недели', '2 жума', '2 weeks'],
        [21, '3 недели', '3 жума', '3 weeks'],
        [28, '4 недели', '4 жума', '4 weeks'],
        [30, '4 недели', '4 жума', '4 weeks'],
        [45, '6 недель', '6 жума', '6 weeks'],
        [56, '8 недель', '8 жума', '8 weeks'],
        [60, '2 месяца', '2 ай', '2 months'],
        [63, '9 недель', '9 жума', '9 weeks'],
        [90, '3 месяца', '3 ай', '3 months'],
        [120, '4 месяца', '4 ай', '4 months'],
        [365, '12 месяцев', '12 ай', '12 months'],
    ])('%i days → «%s» / «%s» / «%s»', (days, ru, ky, en) => {
        expect(formatReturnPeriod(days, 'ru')).toBe(ru);
        expect(formatReturnPeriod(days, 'ky')).toBe(ky);
        expect(formatReturnPeriod(days, 'en')).toBe(en);
    });

    test('Russian plural forms of the larger units', () => {
        expect(formatReturnPeriod(35, 'ru')).toBe('5 недель');
        expect(formatReturnPeriod(30 * 21, 'ru')).toBe('21 месяц');
        expect(formatReturnPeriod(30 * 5, 'ru')).toBe('5 месяцев');
    });
});

describe('texts', () => {
    const input = { elapsedDays: 28, service: { name_ru: 'Стрижка', name_ky: 'Чач кырктыруу', name_en: 'Haircut' }, master: 'Азамат', business: 'Barber X' };

    test('the body in the three languages, with «Записаться» and «Больше не напоминать»', () => {
        expect(returnReminderTexts(input, 'ru')).toMatchObject({
            body: 'Прошло 4 недели после «Стрижка» у мастера Азамат в Barber X. Записаться снова?', action: 'Записаться', stop: 'Больше не напоминать',
        });
        expect(returnReminderTexts(input, 'ky').body).toBe('Barber X: Азамат чебердеги «Чач кырктыруу» кызматынан бери 4 жума өттү. Кайра жазыласызбы?');
        expect(returnReminderTexts(input, 'en')).toMatchObject({
            body: 'It\'s been 4 weeks since your Haircut with Азамат at Barber X. Book again?', action: 'Book', stop: 'Stop reminders',
        });
    });

    test('a missing translation falls back to Russian', () => {
        expect(returnReminderTexts({ ...input, service: { name_ru: 'Стрижка' } }, 'en').service).toBe('Стрижка');
    });
});

describe('return_reminder_check shape', () => {
    test.each([
        [{ action: 'defer' }, { action: 'defer' }],
        [{ action: 'skip', reason: 'newer_visit' }, { action: 'skip', reason: 'newer_visit' }],
        [{ action: 'send' }, { action: 'send' }],
        [
            { action: 'send', due_on: '2027-03-01', days: 28, service_id: 'svc', elapsed_days: 29 },
            { action: 'send', dueOn: '2027-03-01', days: 28, serviceId: 'svc', elapsedDays: 29 },
        ],
    ])('%j', (raw, parsed) => expect(parseReturnReminderCheck(raw)).toEqual(parsed));

    test.each([null, [], { action: 'later' }, { action: 'skip' }, { action: 'send', due_on: '1.3.2027', days: 28, service_id: null, elapsed_days: 1 },
        { action: 'send', due_on: '2027-03-01', days: '28', service_id: null, elapsed_days: 1 }])('rejects %j', (raw) => {
        expect(() => parseReturnReminderCheck(raw)).toThrow(OutboxStoreError);
    });
});

describe('token', () => {
    test('43 base64url characters, only the SHA-256 is stored, the link carries ?stop=1 for «Больше не напоминать»', () => {
        const { token, hash } = createReturnReminderToken();
        expect(token).toMatch(RETURN_REMINDER_TOKEN_PATTERN);
        expect(hash).toBe(hashReturnReminderToken(token));
        expect(hash).toMatch(/^[a-f0-9]{64}$/);
        expect(createReturnReminderToken().token).not.toBe(token);
        expect(returnReminderLink('https://example.invalid/', token)).toBe(`https://example.invalid/rr/${token}`);
        expect(returnReminderLink('https://example.invalid', token, true)).toBe(`https://example.invalid/rr/${token}?stop=1`);
    });
});

describe('planReturnReminder', () => {
    const participant = (values: Partial<ParticipantData> = {}): ParticipantData => ({
        email: 'client@example.invalid', notificationEmails: ['client@example.invalid'], name: 'Synthetic', phone: null, whatsappPhone: null,
        telegramId: null, notifyEmail: true, notifyWhatsApp: true, notifyTelegram: true, whatsappVerified: false, telegramVerified: false, ...values,
    });
    const booking: BookingRow = {
        id: 'booking-1', notification_revision: 3, status: 'paid',
        start_at: '2034-01-01T08:00:00Z', end_at: '2034-01-01T09:00:00Z', created_at: '2033-12-30T10:00:00Z',
        client_id: 'client-1', client_name: 'Synthetic', client_email: 'typed@example.invalid', client_phone: '0555 12-34-56',
        services: { name_ru: 'Укладка', name_en: 'Styling', duration_min: 30, price_from: 100, price_to: 100 },
        staff: { full_name: 'Азамат', email: null, phone: null }, branches: { name: 'Центр', address: null },
        biz: { id: 'biz-1', name: 'Barber <Osh>', tz: 'Asia/Bishkek', slug: 'barber', address: null, phones: null, email_notify_to: [] },
    };
    const guest: BookingRow = { ...booking, client_id: null, source: 'guest' };
    const check = { action: 'send' as const, dueOn: '2034-01-29', days: 28, serviceId: 'svc-1', elapsedDays: 28 };

    function admin(options: { whatsappAllowed?: boolean; serviceError?: boolean } = {}) {
        const rpc = jest.fn(async (name: string) => (name === 'review_request_whatsapp_allowed'
            ? { data: options.whatsappAllowed ?? true, error: null } : { data: null, error: null }));
        const from = jest.fn(() => ({
            select: () => ({ eq: () => ({ maybeSingle: async () => (options.serviceError
                ? { data: null, error: { message: 'down' } }
                : { data: { name_ru: 'Стрижка', name_ky: 'Чач кырктыруу', name_en: 'Haircut' }, error: null }) }) }),
        }));
        return { rpc, from } as never as Parameters<typeof planReturnReminder>[0] & { rpc: jest.Mock };
    }
    function mockClient(client: ParticipantData) {
        jest.mocked(ParticipantDataService).mockImplementation(() => ({ getClientData: jest.fn().mockResolvedValue(client) }) as unknown as ParticipantDataService);
    }
    const issuer = () => {
        const issued: Array<{ bookingId: string; hash: string }> = [];
        return { issued, issue: jest.fn(async (bookingId: string, hash: string) => { issued.push({ bookingId, hash }); }) };
    };

    beforeEach(() => {
        jest.clearAllMocks();
        jest.mocked(listPushTokens).mockResolvedValue([]);
        jest.mocked(getWhatsAppReturnReminderTemplateName).mockReturnValue('');
        jest.mocked(getWhatsAppBookingTemplateLanguage).mockImplementation(locale => (locale === 'default' ? 'ru' : ''));
    });

    test('push first: every install, data { type, token, bookingId, bizId }, one token issued, title = business', async () => {
        mockClient(participant({ telegramId: 1, telegramVerified: true }));
        jest.mocked(listPushTokens).mockResolvedValue([
            { user_id: 'client-1', token: 'ExponentPushToken[aaaaaaaaaaaa]' }, { user_id: 'client-1', token: 'ExponentPushToken[bbbbbbbbbbbb]' },
        ]);
        const { issued, issue } = issuer();
        const plan = await planReturnReminder(admin(), booking, check, issue);
        expect(plan.map(value => value.channel)).toEqual(['push', 'push']);
        expect(issue).toHaveBeenCalledTimes(1);
        const data = plan[0].payload.data as { token: string };
        expect(data).toEqual({ type: 'return_reminder', token: expect.stringMatching(RETURN_REMINDER_TOKEN_PATTERN), bookingId: 'booking-1', bizId: 'biz-1' });
        expect(issued[0]).toEqual({ bookingId: 'booking-1', hash: hashReturnReminderToken(data.token) });
        expect(plan[0].payload).toMatchObject({ title: 'Barber <Osh>', body: 'Прошло 4 недели после «Стрижка» у мастера Азамат в Barber <Osh>. Записаться снова?' });
        plan.forEach(value => expect(value.key).toMatch(/^push:[a-f0-9]{64}$/));
    });

    test('else Telegram in the client language with an escaped text, the link and the stop link', async () => {
        mockClient(participant({ telegramId: 77, telegramVerified: true, locale: 'en' }));
        const { issued, issue } = issuer();
        const plan = await planReturnReminder(admin(), booking, check, issue);
        expect(plan).toHaveLength(1);
        expect(plan[0].channel).toBe('telegram');
        const text = String(plan[0].payload.text);
        expect(text).toContain('It&#039;s been 4 weeks since your Haircut with Азамат at Barber &lt;Osh&gt;. Book again?');
        const token = /\/rr\/([A-Za-z0-9_-]{43})"/.exec(text)?.[1];
        expect(token && hashReturnReminderToken(token)).toBe(issued[0].hash);
        expect(text).toContain(`https://example.invalid/rr/${token}?stop=1`);
        expect(text).toContain('Stop reminders');
    });

    test('an unverified or switched-off Telegram is not used; without a WhatsApp template there is no channel and no token', async () => {
        mockClient(participant({ telegramId: 77, telegramVerified: false, whatsappPhone: '+996555123456', whatsappVerified: true }));
        const { issue } = issuer();
        expect(await planReturnReminder(admin(), booking, check, issue)).toEqual([]);
        mockClient(participant({ telegramId: 77, telegramVerified: true, notifyTelegram: false }));
        expect(await planReturnReminder(admin(), booking, check, issue)).toEqual([]);
        expect(issue).not.toHaveBeenCalled();
    });

    test('WhatsApp with the template: five one-line parameters, the link last; never with less than 20% of the quota', async () => {
        jest.mocked(getWhatsAppReturnReminderTemplateName).mockReturnValue('kezek_return_reminder');
        mockClient(participant({ whatsappPhone: '+996 555 123 456', whatsappVerified: true }));
        const { issued, issue } = issuer();
        const db = admin();
        const plan = await planReturnReminder(db, booking, check, issue);
        expect(plan).toHaveLength(1);
        expect(plan[0].channel).toBe('whatsapp');
        expect(db.rpc).toHaveBeenCalledWith('review_request_whatsapp_allowed', { p_biz_id: 'biz-1' });
        const template = plan[0].payload.template as { name: string; language: { code: string }; components: Array<{ parameters: Array<{ text: string }> }> };
        expect(template.name).toBe('kezek_return_reminder');
        expect(template.language.code).toBe('ru');
        const values = template.components[0].parameters.map(value => value.text);
        expect(values.slice(0, 4)).toEqual(['4 недели', 'Стрижка', 'Азамат', 'Barber <Osh>']);
        expect(hashReturnReminderToken(values[4].replace('https://example.invalid/rr/', ''))).toBe(issued[0].hash);
        expect(plan[0].payload.to).toBe('996555123456');
        expect(await planReturnReminder(admin({ whatsappAllowed: false }), booking, check, issue)).toEqual([]);
    });

    test('a guest: only WhatsApp to the phone of the visit, in Russian while the language is not known; no e-mail ever', async () => {
        jest.mocked(getWhatsAppReturnReminderTemplateName).mockReturnValue('kezek_return_reminder');
        mockClient(participant({ telegramId: 5, telegramVerified: true }));
        const plan = await planReturnReminder(admin(), guest, check, issuer().issue);
        expect(plan.map(value => value.channel)).toEqual(['whatsapp']);
        expect(plan[0].payload.to).toBe('996555123456');
        expect(listPushTokens).not.toHaveBeenCalled();
        jest.mocked(getWhatsAppReturnReminderTemplateName).mockReturnValue('');
        expect(await planReturnReminder(admin(), guest, check, issuer().issue)).toEqual([]);
    });

    test('the service name falls back to the visit when it cannot be read; elapsed days from the visit when not checked', async () => {
        mockClient(participant({ telegramId: 77, telegramVerified: true }));
        const plan = await planReturnReminder(admin({ serviceError: true }), booking, { action: 'send' }, issuer().issue, () => Date.parse('2034-02-15T08:00:00Z'));
        expect(String(plan[0].payload.text)).toContain('Прошло 6 недель после «Укладка»');
    });
});

describe('mappers', () => {
    test('settings, stats, group, service, opt-out', () => {
        expect(mapReturnReminderSettings({ enabled: false, default_days: null, enabled_at: 'x' })).toEqual({ enabled: false, defaultDays: null });
        expect(() => mapReturnReminderSettings({ enabled: true, default_days: 5 })).toThrow(ReturnReminderShapeError);
        expect(mapReturnReminderStats({ sent: 3, booked: 1, days: 30 })).toEqual({ days: 30, sent: 3, booked: 1 });
        expect(() => mapReturnReminderStats({ sent: 1, booked: 2, days: 30 })).toThrow(ReturnReminderShapeError);
        expect(mapServiceGroupReturnReminder({ mode: 'off', days: null, updated: 3 })).toEqual({ returnReminder: { mode: 'off', days: null }, updated: 3 });
        expect(() => mapServiceGroupReturnReminder({ mode: 'days', days: null, updated: 1 })).toThrow(ReturnReminderShapeError);
        expect(mapServiceReturnReminder({ return_reminder_mode: 'business', return_after_days: 30 })).toEqual({ mode: 'business', days: null });
        expect(mapReturnReminderOptOut({ state: 'invalid' })).toEqual({ state: 'invalid' });
        expect(() => mapReturnReminderOptOut({ state: 'done' })).toThrow(ReturnReminderShapeError);
    });

    test('page: invalid → null; an unknown state or a broken row is a shape error', () => {
        expect(mapReturnReminderPage({ state: 'invalid' })).toBeNull();
        expect(() => mapReturnReminderPage({ state: 'expired' })).toThrow(ReturnReminderShapeError);
        expect(() => mapReturnReminderPage({ state: 'open', opted_out: 'none', service_ids: [1] })).toThrow(ReturnReminderShapeError);
    });
});

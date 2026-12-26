/**
 * B-005: every message that reaches a guest is in the language they booked in. The real ParticipantDataService on a fake
 * database, so the column, its absence (before 20261231260000) and the planners are tested together.
 */
import { ParticipantDataService } from '@/lib/notifications/ParticipantDataService';
import { planReturnReminder } from '@/lib/notifications/returnReminderPlanner';
import { planReviewRequest } from '@/lib/notifications/reviewRequestPlanner';
import type { BookingRow } from '@/lib/notifications/types';

jest.mock('@/lib/pushTokens', () => ({ listPushTokens: jest.fn().mockResolvedValue([]) }));
jest.mock('@/lib/env', () => ({
    ...jest.requireActual('@/lib/env'),
    getSiteOrigin: () => 'https://example.invalid', getEmailFrom: () => 'Kelchi <synthetic@example.invalid>',
    getWhatsAppReviewRequestTemplateName: () => 'kezek_review', getWhatsAppReturnReminderTemplateName: () => 'kezek_return',
    getWhatsAppBookingTemplateLanguage: (locale: string) => ({ default: 'ru', ky: 'ky_KG', en: 'en' } as Record<string, string>)[locale],
}));

const guest: BookingRow = {
    id: 'booking-1', notification_revision: 1, status: 'paid', source: 'guest',
    start_at: '2034-01-01T08:00:00Z', end_at: '2034-01-01T09:00:00Z', created_at: '2033-12-30T10:00:00Z',
    client_id: null, client_name: 'Synthetic', client_email: null, client_phone: '+996555123456',
    services: { name_ru: 'Стрижка', name_ky: 'Чач кыркуу', name_en: 'Haircut', duration_min: 30, price_from: 100, price_to: 100 },
    staff: { full_name: 'Азамат', email: null, phone: null }, branches: { name: 'Центр', address: null },
    biz: { id: 'biz-1', name: 'Barber', tz: 'Asia/Bishkek', slug: 'barber', address: null, phones: null, email_notify_to: null },
};

type Answer = { data: unknown; error: { code?: string; message: string } | null };
/** own = the booking's row; latest = the same phone's last online booking with a language. */
function database(own: Answer, latest: Answer = { data: null, error: null }, guestChat: number | null = null) {
    const filters: string[][] = [];
    const admin = {
        from: (table: string) => {
            // «Напоминания в Telegram» from the receipt (audit P10a): the chat a guest linked, if any.
            if (table === 'booking_guest_telegram') {
                const chat = { select: () => chat, eq: () => chat, maybeSingle: async () => ({ data: guestChat ? { chat_id: guestChat } : null, error: null }) };
                return chat;
            }
            if (table !== 'bookings') throw new Error(`a guest has no row in ${table}`);
            const used: string[] = [];
            filters.push(used);
            const note = (name: string) => (...args: unknown[]) => { used.push(`${name}:${args.join('=')}`); return query; };
            const query = {
                select: note('select'), eq: note('eq'), is: note('is'), not: note('not'), order: note('order'), limit: note('limit'),
                maybeSingle: async () => (used.some((filter) => filter.startsWith('eq:id=')) ? own : latest),
            };
            return query;
        },
        rpc: jest.fn().mockResolvedValue({ data: true, error: null }),
    };
    return { admin: admin as never, filters };
}
const row = (client_locale: string | null): Answer => ({ data: { client_locale }, error: null });
const localeOf = async (admin: never, booking = guest) => (await new ParticipantDataService(admin, admin, true).getClientData(booking)).locale;

test('a guest who linked Telegram on the receipt gets that chat as a verified Telegram', async () => {
    const { admin } = database(row('ky'), undefined, 4242);
    const data = await new ParticipantDataService(admin, admin, true).getClientData(guest);
    expect(data).toMatchObject({ telegramId: 4242, telegramVerified: true, notifyTelegram: true, locale: 'ky' });
    const { admin: unlinked } = database(row('ru'));
    expect((await new ParticipantDataService(unlinked, unlinked, true).getClientData(guest)).telegramId).toBeFalsy();
});

test.each(['ru', 'ky', 'en'])('a guest booking made in %s', async (locale) => {
    const { admin, filters } = database(row(locale));
    expect(await localeOf(admin)).toBe(locale);
    expect(filters).toHaveLength(1);
});

test('a visit the desk typed in takes the latest language this phone booked online in at the same business', async () => {
    const { admin, filters } = database(row(null), row('ky'));
    expect(await localeOf(admin, { ...guest, source: 'web', client_phone: '0555 12-34-56' })).toBe('ky');
    expect(filters[1]).toEqual(expect.arrayContaining(['eq:biz_id=biz-1', 'eq:source=guest', 'eq:client_phone=+996555123456']));
});

test('not known: no language at all, no phone, or a database without the column; the message stays in Russian', async () => {
    expect(await localeOf(database(row(null)).admin)).toBeNull();
    expect(await localeOf(database(row(null), row('ky')).admin, { ...guest, client_phone: null })).toBeNull();
    const old = database({ data: null, error: { code: '42703', message: 'column bookings.client_locale does not exist' } });
    expect(await localeOf(old.admin)).toBeNull();
    const plan = await planReturnReminder(old.admin, guest, { action: 'send', elapsedDays: 28 } as never, jest.fn());
    expect((plan[0].payload.template as { language: { code: string } }).language.code).toBe('ru');
});

test('any other read error stops the preparation, as for an account: it is retried, not sent in a wrong language', async () => {
    const { admin } = database({ data: null, error: { code: '57014', message: 'timeout' } });
    await expect(localeOf(admin)).rejects.toThrow('NOTIFICATION_PARTICIPANT_LOOKUP_FAILED');
});

test.each([['ky', 'ky_KG', 'Чач кыркуу'], ['en', 'en', 'Haircut'], ['ru', 'ru', 'Стрижка']])(
    'the review request and the return reminder of a guest who booked in %s', async (locale, code, service) => {
        const { admin } = database(row(locale));
        type Template = { language: { code: string }; components: { parameters: { text: string }[] }[] };
        const review = (await planReviewRequest(admin, guest, 'review_request', jest.fn()))[0].payload.template as Template;
        expect([review.language.code, review.components[0].parameters[0].text]).toEqual([code, service]);
        const back = (await planReturnReminder(admin, guest, { action: 'send', elapsedDays: 28 } as never, jest.fn()))[0].payload.template as Template;
        expect([back.language.code, back.components[0].parameters[1].text]).toEqual([code, service]);
    });

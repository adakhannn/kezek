import { createGuestTelegramLink, guestTokenHash, handleGuestTelegramUpdate } from '@/lib/guestTelegramReminders';
import { sendTelegramBotMessage } from '@/lib/telegramBotApiService';

jest.mock('@/lib/telegramBotApiService', () => ({ sendTelegramBotMessage: jest.fn() }));

type Row = Record<string, unknown>;
const NOW = Date.parse('2026-12-21T10:00:00Z');
const BOOKING = '11111111-1111-4111-8111-111111111111';

/** A tiny stand-in for the service client: two tables, eq filters, maybeSingle, upsert and update. */
function fakeAdmin(tables: { bookings: Row[]; booking_guest_telegram: Row[] }) {
    const admin = {
        from(table: keyof typeof tables) {
            const rows = tables[table];
            const filters: Array<[string, unknown]> = [];
            let patch: Row | null = null;
            const match = () => rows.filter((row) => filters.every(([key, value]) => row[key] === value));
            const builder = {
                select: () => builder,
                eq(key: string, value: unknown) {
                    filters.push([key, value]);
                    if (patch) {
                        match().forEach((row) => Object.assign(row, patch));
                        return Promise.resolve({ error: null });
                    }
                    return builder;
                },
                maybeSingle: () => Promise.resolve({ data: match()[0] ?? null, error: null }),
                upsert(value: Row) {
                    const existing = rows.find((row) => row.booking_id === value.booking_id);
                    if (existing) Object.assign(existing, value);
                    else rows.push({ chat_id: null, ...value });
                    return Promise.resolve({ error: null });
                },
                update(value: Row) {
                    patch = value;
                    return builder;
                },
            };
            return builder;
        },
    };
    return admin as never;
}

const guestBooking = (extra: Row = {}): Row => ({
    id: BOOKING, client_id: null, status: 'confirmed', start_at: '2026-12-22T09:00:00Z', client_locale: 'ru', biz: { tz: 'Asia/Bishkek' }, ...extra,
});

const start = (text: string, chatId = 501, fromId = 501, type = 'private') => ({
    message: { text, chat: { id: chatId, type }, from: { id: fromId } },
});

describe('guest Telegram reminders (audit P10a)', () => {
    beforeEach(() => jest.clearAllMocks());

    test('a guest booking gets a one-day link; only the token hash is stored', async () => {
        const tables = { bookings: [guestBooking()], booking_guest_telegram: [] as Row[] };
        const result = await createGuestTelegramLink(fakeAdmin(tables), BOOKING, NOW);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const token = result.url.match(/\?start=gr_([A-Za-z0-9_-]{32})$/)?.[1];
        expect(token).toBeTruthy();
        expect(result.linked).toBe(false);
        expect(tables.booking_guest_telegram[0]).toMatchObject({
            booking_id: BOOKING, token_hash: guestTokenHash(token!), token_expires_at: new Date(NOW + 86_400_000).toISOString(),
        });
        expect(JSON.stringify(tables.booking_guest_telegram)).not.toContain(token!);
    });

    test.each([
        ['a signed-in client', { client_id: 'user-1' }],
        ['a cancelled booking', { status: 'cancelled' }],
        ['a past booking', { start_at: '2026-12-20T09:00:00Z' }],
    ])('no link for %s', async (_name, extra) => {
        const tables = { bookings: [guestBooking(extra)], booking_guest_telegram: [] as Row[] };
        await expect(createGuestTelegramLink(fakeAdmin(tables), BOOKING, NOW)).resolves.toEqual({ ok: false, reason: 'unavailable' });
        expect(tables.booking_guest_telegram).toHaveLength(0);
    });

    test('an unknown booking is not found', async () => {
        await expect(createGuestTelegramLink(fakeAdmin({ bookings: [], booking_guest_telegram: [] }), BOOKING, NOW))
            .resolves.toEqual({ ok: false, reason: 'not_found' });
    });

    test('/start with the token links the private chat once and says so', async () => {
        const tables = { bookings: [guestBooking()], booking_guest_telegram: [] as Row[] };
        const admin = fakeAdmin(tables);
        const link = await createGuestTelegramLink(admin, BOOKING, NOW);
        const token = link.ok ? link.url.split('gr_')[1] : '';

        await expect(handleGuestTelegramUpdate(admin, start(`/start gr_${token}`), NOW + 1000)).resolves.toBe(true);
        expect(tables.booking_guest_telegram[0].chat_id).toBe(501);
        expect(sendTelegramBotMessage).toHaveBeenCalledWith({ chatId: 501, text: expect.stringContaining('Готово') });

        // The same link again (copied to someone else) does not move the reminders.
        await handleGuestTelegramUpdate(admin, start(`/start gr_${token}`, 777, 777), NOW + 2000);
        expect(tables.booking_guest_telegram[0].chat_id).toBe(501);
        expect(sendTelegramBotMessage).toHaveBeenLastCalledWith({ chatId: 777, text: expect.stringContaining('устарела') });
    });

    test('an expired link is refused', async () => {
        const tables = { bookings: [guestBooking()], booking_guest_telegram: [] as Row[] };
        const admin = fakeAdmin(tables);
        const link = await createGuestTelegramLink(admin, BOOKING, NOW);
        const token = link.ok ? link.url.split('gr_')[1] : '';
        await handleGuestTelegramUpdate(admin, start(`/start gr_${token}`), NOW + 86_400_001);
        expect(tables.booking_guest_telegram[0].chat_id).toBeNull();
        expect(sendTelegramBotMessage).toHaveBeenCalledWith({ chatId: 501, text: expect.stringContaining('устарела') });
    });

    test('a group chat or another update is not linked', async () => {
        const tables = { bookings: [guestBooking()], booking_guest_telegram: [] as Row[] };
        const admin = fakeAdmin(tables);
        const link = await createGuestTelegramLink(admin, BOOKING, NOW);
        const token = link.ok ? link.url.split('gr_')[1] : '';
        await expect(handleGuestTelegramUpdate(admin, start(`/start gr_${token}`, -100, 501, 'group'), NOW)).resolves.toBe(true);
        await expect(handleGuestTelegramUpdate(admin, start('/start'), NOW)).resolves.toBe(false);
        await expect(handleGuestTelegramUpdate(admin, start('привет'), NOW)).resolves.toBe(false);
        expect(tables.booking_guest_telegram[0].chat_id).toBeNull();
        expect(sendTelegramBotMessage).not.toHaveBeenCalled();
    });
});

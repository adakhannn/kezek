import { logWarn } from '@/lib/log';
import { closeTelegramChat, openTelegramChat, uniqueTelegramRecipients } from '@/lib/notifications/telegramRecipients';
import type { ParticipantData } from '@/lib/notifications/types';

jest.mock('@/lib/log', () => ({ logWarn: jest.fn(), logError: jest.fn(), logDebug: jest.fn() }));

function participant(overrides: Partial<ParticipantData> = {}): ParticipantData {
    return { email: null, notificationEmails: [], name: null, phone: null, whatsappPhone: null,
        telegramId: null, notifyEmail: false, notifyWhatsApp: false, notifyTelegram: true,
        whatsappVerified: false, telegramVerified: true, ...overrides };
}

describe('a chat that closes and opens again (B-125)', () => {
    /** The rows of profiles the update would change, and what it writes. */
    function admin(rows: Array<Record<string, unknown>>, error: unknown = null) {
        const written: Array<{ id: unknown; values: Record<string, unknown> }> = [];
        const from = jest.fn(() => ({ update: (values: Record<string, unknown>) => {
            let touched = rows;
            const chain = {
                eq: (column: string, value: unknown) => { touched = touched.filter((row) => row[column] === value); return chain; },
                not: (column: string, operator: string, value: unknown) => {
                    if (operator !== 'is') throw new Error(operator);
                    touched = touched.filter((row) => (row[column] ?? null) !== value); return chain;
                },
                then: (resolve: (answer: unknown) => unknown) => {
                    if (!error) for (const row of touched) { Object.assign(row, values); written.push({ id: row.id, values }); }
                    return Promise.resolve({ error }).then(resolve);
                },
            };
            return chain;
        } }));
        return { client: { from } as never, from, written };
    }
    const person = (over: Record<string, unknown> = {}) => ({ id: 'client', telegram_id: 7, notify_telegram: true, telegram_closed_at: null, ...over });
    beforeEach(() => jest.clearAllMocks());

    test('closed: the switch goes off with a date; written to the bot: on again, without it; the next person is not touched', async () => {
        const rows = [person(), person({ id: 'other', telegram_id: 8 })];
        const { client, from } = admin(rows);
        await closeTelegramChat(client, 7);
        expect(from).toHaveBeenCalledWith('profiles');
        expect(rows[0]).toMatchObject({ notify_telegram: false, telegram_closed_at: expect.stringMatching(/^20\d\d-/) });
        await openTelegramChat(client, 7);
        expect(rows).toEqual([person(), person({ id: 'other', telegram_id: 8 })]);
    });

    test('what the person switched off stays off: no date at a refusal, and no way back by a message', async () => {
        const rows = [person({ notify_telegram: false })];
        const { client, written } = admin(rows);
        await closeTelegramChat(client, 7);
        await openTelegramChat(client, 7);
        expect([rows, written]).toEqual([[person({ notify_telegram: false })], []]);
    });

    test('a message of somebody whose chat was never closed writes nothing', async () => {
        const { client, written } = admin([person()]);
        await openTelegramChat(client, 7);
        expect(written).toEqual([]);
    });

    test('an update that failed: closing says so, opening only logs it, without the number of the chat', async () => {
        const { client } = admin([person({ telegram_id: 700100200, telegram_closed_at: '2026-12-31T00:00:00Z' })], { code: '42703', message: 'column profiles.telegram_closed_at does not exist' });
        await expect(closeTelegramChat(client, 700100200)).rejects.toThrow('TELEGRAM_CHAT_NOT_CLOSED');
        await expect(openTelegramChat(client, 700100200)).resolves.toBeUndefined();
        await expect(openTelegramChat({} as never, 700100200)).resolves.toBeUndefined();
        expect(logWarn).toHaveBeenCalledTimes(2);
        expect(JSON.stringify(jest.mocked(logWarn).mock.calls)).not.toContain('700100200');
    });
});

describe('unique eligible Telegram booking recipients', () => {
    test('one chat gets one identical message across client, staff and owner roles', () => {
        const data = participant({ telegramId: 123 });
        expect(uniqueTelegramRecipients(data, data, data)).toEqual([{ role: 'client', data }]);
    });
    test('distinct chat recipients remain independent', () => {
        expect(uniqueTelegramRecipients(participant({ telegramId: 1 }), participant({ telegramId: 2 }), participant({ telegramId: 3 }))
            .map(({ role, data }) => [role, data.telegramId])).toEqual([['client', 1], ['staff', 2], ['owner', 3]]);
    });
    test('disabled first role does not suppress an eligible later role with the same chat', () => {
        const owner = participant({ telegramId: 123 });
        expect(uniqueTelegramRecipients(participant({ telegramId: 123, notifyTelegram: false }), participant(), owner))
            .toEqual([{ role: 'owner', data: owner }]);
    });
    test('client verification remains required, without changing staff eligibility', () => {
        const staff = participant({ telegramId: 123, telegramVerified: false });
        expect(uniqueTelegramRecipients(staff, staff, participant())).toEqual([{ role: 'staff', data: staff }]);
        expect(uniqueTelegramRecipients(staff, participant(), participant())).toEqual([]);
    });
    test('no chat or disabled notifications produce no recipients', () => {
        expect(uniqueTelegramRecipients(participant(), participant({ telegramId: 123, notifyTelegram: false }), participant())).toEqual([]);
    });
    test('deduplication is scoped to one event, not persistent across booking changes', () => {
        const data = participant({ telegramId: 123 });
        expect(uniqueTelegramRecipients(data, data, data)).toHaveLength(1);
        expect(uniqueTelegramRecipients(data, data, data)).toHaveLength(1);
    });
});

import { staffChatLastAt, staffChatListLastAt, staffChatPollMs } from './clientChat';

const NOW = Date.parse('2026-12-21T10:00:00Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();

describe('staffChatPollMs', () => {
    test('a conversation asks often while someone writes and rarely when it is quiet', () => {
        expect(staffChatPollMs('thread', ago(30_000), NOW)).toBe(5_000);
        expect(staffChatPollMs('thread', ago(120_000), NOW)).toBe(10_000);
        expect(staffChatPollMs('thread', ago(600_000), NOW)).toBe(30_000);
        expect(staffChatPollMs('thread', null, NOW)).toBe(30_000);
        expect(staffChatPollMs('thread', 'not a date', NOW)).toBe(30_000);
    });

    test('the list asks every 20 s after a move and every minute otherwise', () => {
        expect(staffChatPollMs('list', ago(60_000), NOW)).toBe(20_000);
        expect(staffChatPollMs('list', ago(400_000), NOW)).toBe(60_000);
        expect(staffChatPollMs('list', undefined, NOW)).toBe(60_000);
    });

    test('a clock ahead of the server counts as a fresh message', () => {
        expect(staffChatPollMs('thread', new Date(NOW + 5_000).toISOString(), NOW)).toBe(5_000);
    });
});

test('the last move is the newest message, else the start, and the newest conversation of a list', () => {
    expect(staffChatLastAt({ created_at: ago(900_000), messages: [] })).toBe(ago(900_000));
    expect(staffChatLastAt({ created_at: ago(900_000), messages: [{ at: ago(10_000) } as never] })).toBe(ago(10_000));
    expect(staffChatLastAt(null)).toBeNull();
    expect(staffChatListLastAt([{ last_at: ago(50_000) }, { last_at: ago(5_000) }, { last_at: ago(90_000) }])).toBe(ago(5_000));
    expect(staffChatListLastAt([])).toBeNull();
});

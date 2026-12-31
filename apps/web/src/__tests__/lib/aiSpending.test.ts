import { passedMark, readAiSpending, tellAboutAiSpending, type AiSpending } from '@/lib/aiSpending';
import { getRecipient } from '@/lib/businessRoleApplicationNotificationService';
import { logError } from '@/lib/log';
import { sendEmail } from '@/lib/senders/email';
import { sendTelegram } from '@/lib/senders/telegram';

/*
 * «The AI has cost more than 10 $ in December» (docs/OPERATIONS.md «Расход на ИИ»): who is told, when, and that a letter nobody got is tried again. The sums
 * themselves are counted by the database: scripts/sql/probe-booking-whatsapp-and-ai-limits.sql.
 */
jest.mock('@/lib/businessRoleApplicationNotificationService', () => ({ getRecipient: jest.fn() }));
jest.mock('@/lib/senders/email', () => ({ sendEmail: jest.fn() }));
jest.mock('@/lib/senders/telegram', () => ({ sendTelegram: jest.fn() }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

const spending: AiSpending = {
    month: '2026-12-01', client_chat: 9_120_000, home_chat: 1_004_000, cabinet: 0, weekly_tips: 146_000, total: 10_270_000, alert_from: 10_000_000, told: 0,
};
const admin = (answer: unknown, { ids = ['admin-1'], keep = null as unknown } = {}) => {
    const rpc = jest.fn((name: string, args?: { p_now?: string }) => {
        const result = Promise.resolve(name === 'ai_spending' ? (typeof answer === 'function' ? answer(args!.p_now) : answer) : name === 'super_admin_user_ids' ? { data: ids, error: null } : { data: null, error: keep });
        return Object.assign(result, { abortSignal: () => result });
    });
    return { rpc, told: () => rpc.mock.calls.filter(([name]) => name === 'ai_spending_told').map(([, args]) => args) };
};
/** 15:00 in Bishkek, as the daily check runs; the 31st, so no other month is looked at. */
const TODAY = new Date('2026-12-31T09:00:00Z');
const run = (client: ReturnType<typeof admin>, now = TODAY) => tellAboutAiSpending(client as unknown as Parameters<typeof tellAboutAiSpending>[0], now);
const person = { locale: 'ru', canReceiveEmail: true, emails: ['owner@example.test'], canReceiveTelegram: false, telegramId: null };

beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getRecipient).mockResolvedValue(person as never);
    jest.mocked(sendEmail).mockResolvedValue(undefined);
    jest.mocked(sendTelegram).mockResolvedValue(undefined as never);
});

test.each([
    ['below the first mark', 9_999_999, 0, 10_000_000, null],
    ['the first mark', 10_000_000, 0, 10_000_000, 10_000_000],
    ['the same mark is told once', 19_999_999, 10_270_000, 10_000_000, null],
    ['the next mark', 20_000_001, 10_270_000, 10_000_000, 20_000_000],
    ['several marks in one day are one letter', 47_000_000, 10_270_000, 10_000_000, 40_000_000],
    ['a lower alert sum does not repeat what has been told', 10_300_000, 10_270_000, 5_000_000, null],
    ['0 = never', 900_000_000, 0, 0, null],
])('%s', (_name, total, told, alert_from, mark) => {
    expect(passedMark({ ...spending, total, told, alert_from })).toBe(mark);
});

test('the letter says what was spent on what, that nothing is switched off, where to change the limits and when the next one comes', async () => {
    const client = admin({ data: spending, error: null });
    expect(await run(client)).toBe('told');
    const { to, subject, text } = jest.mocked(sendEmail).mock.calls[0][0];
    expect([to, subject]).toEqual(['owner@example.test', 'Kelchi: ИИ потратил больше 10 $ за декабрь']);
    expect(text).toContain('За декабрь ИИ потратил 10,27 $: чат записи 9,12, чат на главной 1, «Помощник» 0, советы недели 0,15.');
    expect(text).toContain('Ничего не отключено');
    expect(text).toContain('https://kelchi.kg/admin/billing/settings');
    expect(text).toContain('сумма перейдёт 20 $');
    expect(client.told()).toEqual([{ p_month: '2026-12-01', p_micro_usd: 10_270_000 }]);
});

test('every super administrator reads it in their own language, by e-mail and in Telegram', async () => {
    jest.mocked(getRecipient).mockImplementation(async (_admin, id) => ({ ...person, locale: id === 'admin-1' ? 'ky' : 'en', emails: [`${id}@example.test`], canReceiveTelegram: true, telegramId: 7 }) as never);
    await run(admin({ data: spending, error: null }, { ids: ['admin-1', 'admin-2'] }));
    const letters = jest.mocked(sendEmail).mock.calls.map(([letter]) => letter);
    expect(letters.map(({ subject }) => subject)).toEqual(['Kelchi: ЖИ декабрь айында 10 доллардан көп коротту', 'Kelchi: AI has cost more than $10 in December']);
    expect(letters[0].text).toContain('ЖИ декабрь айында 10,27 $ коротту: жазылуу чаты 9,12');
    expect(letters[1].text).toContain('AI has cost $10.27 in December: booking chat $9.12');
    expect(jest.mocked(sendTelegram)).toHaveBeenCalledTimes(2);
    for (const { text } of letters) expect(text).not.toMatch(/\{\w+\}/);
});

test('nothing new to tell: nobody is looked up', async () => {
    const client = admin({ data: { ...spending, told: 10_000_000 }, error: null });
    expect(await run(client)).toBe('quiet');
    expect(client.rpc.mock.calls.map(([name]) => name)).toEqual(['ai_spending']);
    expect(sendEmail).not.toHaveBeenCalled();
});

test.each([
    ['2027-01-01T09:00:00Z', ['2026-12-29', '2027-01-01']],
    ['2027-01-03T09:00:00Z', ['2026-12-31', '2027-01-03']],
    ['2027-01-04T09:00:00Z', ['2027-01-04']],
    // Already the 1st in Bishkek, still the 31st in Greenwich.
    ['2026-12-31T19:00:00Z', ['2026-12-28', '2026-12-31']],
])('%s: the days the month is asked for, %j', async (now, days) => {
    const client = admin({ data: { ...spending, told: 10_270_000 }, error: null });
    expect(await run(client, new Date(now))).toBe('quiet');
    expect(client.rpc.mock.calls.map(([name, args]) => [name, args?.p_now?.slice(0, 10)])).toEqual(days.map((day) => ['ai_spending', day]));
});

test('what the last evening of a month cost is told on the 1st, under the name of that month', async () => {
    const january = { ...spending, month: '2027-01-01', client_chat: 0, home_chat: 0, weekly_tips: 0, total: 0, told: 0 };
    const client = admin((at: string) => ({ data: at.startsWith('2026-12') ? spending : january, error: null }));
    expect(await run(client, new Date('2027-01-01T09:00:00Z'))).toBe('told');
    expect(jest.mocked(sendEmail).mock.calls.map(([{ subject }]) => subject)).toEqual(['Kelchi: ИИ потратил больше 10 $ за декабрь']);
    expect(client.told()).toEqual([{ p_month: '2026-12-01', p_micro_usd: 10_270_000 }]);
});

test('a letter nobody got is not «told»: it is tried again the next day; one of two channels is enough', async () => {
    jest.mocked(sendEmail).mockRejectedValue(new Error('EMAIL_REFUSED: daily_quota_exceeded'));
    const refused = admin({ data: spending, error: null });
    expect(await run(refused)).toBe('failed');
    expect(refused.told()).toEqual([]);
    expect(logError).toHaveBeenCalledTimes(1);

    const nobody = admin({ data: spending, error: null }, { ids: [] });
    expect([await run(nobody), nobody.told()]).toEqual(['failed', []]);

    jest.mocked(getRecipient).mockResolvedValue({ ...person, canReceiveTelegram: true, telegramId: 7 } as never);
    const telegram = admin({ data: spending, error: null });
    expect([await run(telegram), telegram.told().length]).toEqual(['told', 1]);
});

test('a database that does not answer, or answers something else, never throws and never writes', async () => {
    for (const answer of [{ data: null, error: { code: 'PGRST202' } }, { data: null, error: null }, { data: { ...spending, total: '10' }, error: null }, { data: { ...spending, alert_from: null }, error: null }]) {
        const client = admin(answer);
        expect([await run(client), client.told()]).toEqual(['failed', []]);
        await expect(readAiSpending(client as unknown as Parameters<typeof readAiSpending>[0])).rejects.toThrow('AI_SPENDING_UNAVAILABLE');
    }
    expect(sendEmail).not.toHaveBeenCalled();
});

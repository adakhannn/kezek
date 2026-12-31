/**
 * @jest-environment node
 */
import { runBillingDaily } from '@/lib/billing/billingCronService';
import { renderBillingNotice } from '@/lib/billing/billingNotifications';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

/** W-010: the owner is told when the WhatsApp messages of the month are used up, once, also before the tariffs are launched. */

const NOW = new Date('2027-01-20T02:00:00Z');
const RENEWS = '2027-01-31T18:00:00+00:00';

type Place = { id: string; tz: string | null; limit: number | null; used: number; waiting?: boolean };
type Row = {
    id: string; biz_id: string; kind: string; period_key: string; payload: Record<string, unknown>;
    sent_at: string | null; claimed_until: string | null; attempts: number; channels: string[];
};
type Test = (row: Record<string, unknown>) => boolean;

const UNIQUE = 'biz_id,kind,period_key';
const later = (now: string) => new Date(Date.parse(now) + 15 * 60_000).toISOString();

/** Filters of the database API: they keep the rows they name, and only those. */
function filters() {
    const tests: Test[] = [];
    const lessThan = (column: string, value: unknown): Test => row => row[column] !== null && (row[column] as number) < (value as number);
    return {
        keeps: (row: object) => tests.every(test => test(row as Record<string, unknown>)),
        eq: (column: string, value: unknown) => { tests.push(row => row[column] === value); },
        lt: (column: string, value: unknown) => { tests.push(lessThan(column, value)); },
        or: (text: string) => {
            const any = text.split(',').map((one): Test => {
                const [column, operator, ...value] = one.split('.');
                return operator === 'is' ? row => row[column] === null : lessThan(column, value.join('.'));
            });
            tests.push(row => any.some(test => test(row)));
        },
    };
}

/** The part of the database the daily run touches: the places, their limits and the table of notices with its unique key. */
function database(places: Place[], { launched = false, broken = [] as string[], deleted = [] as string[], maxRows = 1000 } = {}) {
    const rows: Row[] = [];
    const place = (id: string) => places.find(one => one.id === id)!;
    const rpc = jest.fn(async (name: string, args: Record<string, unknown>) => {
        const one = args.p_biz ? place(String(args.p_biz)) : null;
        if (one && broken.includes(name)) return { data: null, error: { code: 'XX000' } };
        if (name === 'business_whatsapp_allowance') return { data: one!.limit === null ? null : Math.max(one!.limit - one!.used, 0), error: null };
        if (name === 'business_entitlements') return { data: { limits: { whatsapp_monthly: one!.limit }, usage: { whatsapp_this_month: one!.used }, ai_resets_at: RENEWS }, error: null };
        if (name === 'billing_daily_tick') {
            const now = String(args.p_now);
            const free = rows.filter(row => launched && row.sent_at === null && row.attempts < 5 && (row.claimed_until === null || row.claimed_until < now));
            free.forEach(row => { row.claimed_until = later(now); });
            return { data: { launched, notifications: free.map(row => ({ ...row })) }, error: null };
        }
        const row = rows.find(({ id }) => id === args.p_id)!;
        Object.assign(row, { attempts: row.attempts + 1, claimed_until: null });
        if (args.p_sent) Object.assign(row, { sent_at: NOW.toISOString(), channels: args.p_channels });
        return { data: null, error: null };
    });
    const from = jest.fn((table: string) => {
        const { keeps, eq, lt, or } = filters();
        if (table === 'businesses') {
            const chain = {
                select: () => chain, eq: (column: string, value: unknown) => { eq(column, value); return chain; }, order: () => chain,
                range: async (first: number, last: number) => ({
                    data: places.map(({ id, tz, waiting }) => ({ id, tz, is_approved: !waiting })).filter(keeps)
                        .slice(first, Math.min(last + 1, first + maxRows)), error: null,
                }),
            };
            return chain;
        }
        return {
            upsert: jest.fn(async (row: Pick<Row, 'biz_id' | 'kind' | 'period_key' | 'payload'>, { onConflict, ignoreDuplicates }: { onConflict: string; ignoreDuplicates: boolean }) => {
                if (onConflict !== UNIQUE) return { error: { code: '42P10' } };
                if (deleted.includes(row.biz_id)) return { error: { code: '23503' } };
                const known = rows.find(old => old.biz_id === row.biz_id && old.kind === row.kind && old.period_key === row.period_key);
                if (!known) rows.push({ ...row, id: `n${rows.length + 1}`, sent_at: null, claimed_until: null, attempts: 0, channels: [] });
                else if (!ignoreDuplicates) Object.assign(known, row);
                return { error: null };
            }),
            update: (change: Partial<Row>) => {
                const chain = {
                    eq: (column: string, value: unknown) => { eq(column, value); return chain; },
                    is: (column: string, value: unknown) => { eq(column, value); return chain; },
                    lt: (column: string, value: unknown) => { lt(column, value); return chain; },
                    or: (text: string) => { or(text); return chain; },
                    select: async () => {
                        const found = rows.filter(keeps);
                        found.forEach(row => { Object.assign(row, change); });
                        return { data: found.map(row => ({ ...row })), error: null };
                    },
                };
                return chain;
            },
        };
    });
    return { admin: { rpc, from, auth: {} } as never, rows, rpc };
}

const sent = () => jest.fn().mockResolvedValue({ sent: true, channels: ['email'] });

describe('the WhatsApp messages of the month are used up', () => {
    const places: Place[] = [
        { id: 'full', tz: 'Asia/Bishkek', limit: 50, used: 50 },
        { id: 'over', tz: null, limit: 50, used: 51 },
        { id: 'some-left', tz: 'Asia/Bishkek', limit: 50, used: 49 },
        { id: 'none-in-plan', tz: 'Asia/Bishkek', limit: 0, used: 0 },
        { id: 'no-limit', tz: 'Asia/Bishkek', limit: null, used: 900 },
        { id: 'not-approved', tz: 'Asia/Bishkek', limit: 50, used: 50, waiting: true },
    ];

    it.each([false, true])('its owner is told once a month (tariffs launched: %s)', async (launched) => {
        const { admin, rows } = database(places, { launched });
        const send = sent();
        const first = await runBillingDaily(admin, NOW, send);
        expect(send.mock.calls.map(([notice]) => notice)).toEqual([
            { bizId: 'full', kind: 'whatsapp_used_up', payload: { limit: 50, resets_at: RENEWS } },
            { bizId: 'over', kind: 'whatsapp_used_up', payload: { limit: 50, resets_at: RENEWS } },
        ]);
        expect(rows.map(({ period_key, channels }) => [period_key, channels])).toEqual([['2027-02-01:50', ['email']], ['2027-02-01:50', ['email']]]);
        expect(first).toEqual({ ok: true, data: { launched, whatsapp_used_up: 2, notifications: { queued: 2, sent: 2, failed: 0 } } });

        const nextDay = await runBillingDaily(admin, new Date('2027-01-21T02:00:00Z'), send);
        expect(send).toHaveBeenCalledTimes(2);
        expect(nextDay).toEqual({ ok: true, data: { launched, whatsapp_used_up: 2, notifications: { queued: 0, sent: 0, failed: 0 } } });
    });

    it.each([false, true])('a notice that did not go out is tried again the next day, and not any more when its month is over (tariffs launched: %s)', async (launched) => {
        const { admin, rows } = database([places[0]], { launched });
        const send = jest.fn().mockResolvedValue({ sent: false, channels: [] });
        await runBillingDaily(admin, NOW, send);
        await runBillingDaily(admin, new Date('2027-01-21T02:00:00Z'), send);
        expect(send).toHaveBeenCalledTimes(2);
        expect(rows[0]).toMatchObject({ sent_at: null, attempts: 2 });

        await runBillingDaily(admin, new Date('2027-02-01T02:00:00Z'), send);
        expect(send).toHaveBeenCalledTimes(2);
        expect(rows[0]).toMatchObject({ sent_at: expect.any(String), channels: [] });
    });

    it('a raised limit that is used up again is told again', async () => {
        const raised = { ...places[0] };
        const { admin } = database([raised]);
        const send = sent();
        await runBillingDaily(admin, NOW, send);
        Object.assign(raised, { limit: 100, used: 70 });
        await runBillingDaily(admin, NOW, send);
        expect(send).toHaveBeenCalledTimes(1);
        raised.used = 100;
        await runBillingDaily(admin, NOW, send);
        expect(send).toHaveBeenCalledTimes(2);
        expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ payload: { limit: 100, resets_at: RENEWS } }));
    });

    it('a notice that another run has just taken is left to it', async () => {
        const { admin, rows } = database([places[0]]);
        const send = jest.fn().mockResolvedValue({ sent: false, channels: [] });
        await runBillingDaily(admin, NOW, send);
        rows[0].claimed_until = later(NOW.toISOString());
        await runBillingDaily(admin, NOW, send);
        expect(send).toHaveBeenCalledTimes(1);
        await runBillingDaily(admin, new Date(NOW.getTime() + 16 * 60_000), send);
        expect(send).toHaveBeenCalledTimes(2);
    });

    it('before the launch only these notices are taken, and none that has failed five times', async () => {
        const { admin, rows } = database([places[0]]);
        const waiting = { biz_id: 'full', payload: { limit: 50, resets_at: RENEWS }, sent_at: null, claimed_until: null, channels: [] };
        rows.push({ ...waiting, id: 'tariff', kind: 'renewal_due', period_key: '2027-01-27:d7', attempts: 0 });
        rows.push({ ...waiting, id: 'given-up', kind: 'whatsapp_used_up', period_key: '2027-02-01:40', attempts: 5 });
        const send = sent();
        await expect(runBillingDaily(admin, NOW, send)).resolves.toMatchObject({ data: { notifications: { queued: 1, sent: 1, failed: 0 } } });
        expect(rows.map(({ id, sent_at }) => [id, sent_at !== null])).toEqual([['tariff', false], ['given-up', false], ['n3', true]]);
    });

    it('one place costs nobody else the notice: deleted meanwhile, or with a time zone nobody knows', async () => {
        const { admin, rows } = database([{ ...places[0], id: 'gone' }, { ...places[0], id: 'mars', tz: 'Mars/Olympus' }, places[0]], { deleted: ['gone'] });
        const send = sent();
        await expect(runBillingDaily(admin, NOW, send)).resolves.toMatchObject({ ok: true, data: { whatsapp_used_up: 2 } });
        expect(send.mock.calls.map(([{ bizId }]) => bizId)).toEqual(['mars', 'full']);
        expect(rows.map(({ period_key }) => period_key)).toEqual(['2027-02-01:50', '2027-02-01:50']);
    });

    it('all places are looked through, also when an answer holds only a part of them', async () => {
        const many = Array.from({ length: 23 }, (_, index) => ({ ...places[0], id: `place-${index}` }));
        const { admin } = database(many, { maxRows: 10 });
        const send = sent();
        await expect(runBillingDaily(admin, NOW, send)).resolves.toMatchObject({ ok: true, data: { whatsapp_used_up: 23, notifications: { queued: 23, sent: 23, failed: 0 } } });
        expect(new Set(send.mock.calls.map(([{ bizId }]) => bizId)).size).toBe(23);
    });

    it('the reminders of the tariffs go first and do not wait for the places', async () => {
        const { admin, rows, rpc } = database(places, { launched: true });
        rows.push({ id: 'tariff', biz_id: 'full', kind: 'renewal_due', period_key: '2027-01-27:d7', payload: {}, sent_at: null, claimed_until: null, attempts: 0, channels: [] });
        const order: string[] = [];
        const send = jest.fn(async ({ kind }: { kind: string }) => { order.push(kind); return { sent: true, channels: ['email'] }; });
        rpc.mockImplementation(((original) => async (name: string, args: Record<string, unknown>) => { order.push(name); return original(name, args); })(rpc.getMockImplementation()!));
        await runBillingDaily(admin, NOW, send as never);
        expect(order.slice(0, 4)).toEqual(['billing_daily_tick', 'renewal_due', 'mark_billing_notification', 'business_whatsapp_allowance']);
        expect(send).toHaveBeenCalledTimes(3);
    });

    it.each(['business_whatsapp_allowance', 'business_entitlements'])('nobody is told anything when %s fails', async (name) => {
        const { admin, rows } = database(places, { broken: [name] });
        const send = sent();
        await expect(runBillingDaily(admin, NOW, send)).resolves.toMatchObject({ ok: true, data: { whatsapp_used_up: 0 } });
        expect(send).not.toHaveBeenCalled();
        expect(rows).toEqual([]);
    });
});

it.each([
    ['ru', 'Kelchi: сообщения WhatsApp на этот месяц закончились', '«Салон Ай»: все сообщения WhatsApp на этот месяц отправлены, их было 50. До 01.02.2027 клиентам без приложения Kelchi и без Telegram'],
    ['ky', 'Kelchi: бул айдын WhatsApp билдирүүлөрү түгөндү', '«Салон Ай»: бул айдын WhatsApp билдирүүлөрүнүн баары жөнөтүлдү, алар 50 болчу. 01.02.2027 чейин'],
    ['en', 'Kelchi: the WhatsApp messages of this month are used up', 'Салон Ай: all WhatsApp messages of this month have been sent, there were 50. Until 01.02.2027 nothing arrives'],
] as const)('the letter in %s says how many there were, until when and whom it touches', (locale, subject, beginning) => {
    const letter = renderBillingNotice('whatsapp_used_up', locale, {
        business: 'Салон Ай', tz: 'Asia/Bishkek', plans: {}, payload: { limit: 50, resets_at: RENEWS }, origin: 'https://kelchi.kg',
    });
    expect(letter.subject).toBe(subject);
    expect(letter.text.startsWith(beginning)).toBe(true);
    expect(letter.text).toContain('https://kelchi.kg/dashboard/billing');
    expect(letter.text).not.toMatch(/[{}]/);
});

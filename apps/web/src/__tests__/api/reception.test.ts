/**
 * The doors of the shared tablet (docs/RECEPTION_DESK.md): what opens /api/reception, what its key opens nowhere else, the QR, the screen of a client, and
 * what never reaches a log. What each command may do is proved on a real database: scripts/sql/probe-reception-desk.sql and
 * scripts/test-reception-desk-isolated.mjs.
 */
jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('next/server', () => ({ ...jest.requireActual('next/server'), after: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/authBiz', () => ({ getBizContextForManagers: jest.fn(async () => ({ bizId: 'biz', userId: 'owner' })) }));
jest.mock('@/lib/requestAuthContext', () => ({ resolveRequestAuthContext: jest.fn(async () => ({ user: { id: 'person' } })) }));
jest.mock('@/lib/walkInQueue/queueNotifyNow', () => ({ scheduleQueueNotification: jest.fn() }));
jest.mock('@/lib/bookingCancelRouteService', () => ({ cancelByBusiness: jest.fn(async ({ db }: { db: { rpc: (name: string, args: object) => PromiseLike<{ error: unknown }> } }) => {
    const { error } = await db.rpc('cancel_booking_by_business', {});
    return error ? { ok: false, error: 'cancel_failed', message: 'Could not be saved', status: 500 } : { ok: true };
}) }));
jest.mock('@/lib/rateLimit', () => ({
    withRateLimit: jest.fn((_req: Request, _config: unknown, handler: () => Promise<Response>) => handler()), checkRateLimit: jest.fn(async () => ({ success: true })),
    checkMemoryRateLimits: jest.fn(() => ({ success: true })),
    checkVerifiedPrincipalRateLimit: jest.fn(async () => ({ success: true })), rateLimitDeniedResponse: jest.fn(() => new Response('{}', { status: 429 })), RateLimitConfigs: { normal: {}, authenticatedIngress: {} },
}));
jest.mock('@/lib/senders/email', () => ({ sendEmail: jest.fn() }));
jest.mock('@/lib/senders/telegram', () => ({ sendTelegram: jest.fn() }));
jest.mock('@/lib/businessRoleApplicationNotificationService', () => ({ getRecipient: jest.fn() }));
jest.mock('@/lib/cookies', () => ({ getLocaleFromCookieServer: jest.fn(async () => null) }));
jest.mock('next/headers', () => ({ headers: jest.fn(async () => new Headers()) }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { strictDb, type Row } from './strictDb';

import { getRecipient } from '@/lib/businessRoleApplicationNotificationService';
import { logDebug, logError, logWarn } from '@/lib/log';
import { checkMemoryRateLimits, withRateLimit } from '@/lib/rateLimit';
import { CLAIM_COOKIE, DEVICE_COOKIE, hashDoorCode, hashKey, isOwnOrigin, newCode, newDoorCode, newDoorNumber, newKey, readCode, readDoorCode, secretLabel } from '@/lib/reception/device';
import { runDeskNotices } from '@/lib/reception/ownerNotice';
import { sendEmail } from '@/lib/senders/email';
import { sendTelegram } from '@/lib/senders/telegram';
import { getServiceClient } from '@/lib/supabaseService';
import { scheduleQueueNotification } from '@/lib/walkInQueue/queueNotifyNow';

const SRC = path.resolve(__dirname, '../..');
const ROUTES = path.join(SRC, 'app/api/reception');
const SECRET = 'a throwaway value of this test only, long enough';
const uuid = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const [BIZ, BRANCH, PERSON, UNLOCK, BOOKING, SERVICE, STAFF] = [1, 2, 3, 4, 5, 6, 7].map(uuid);
const VISIT = 'aaaaaaaa-1111-4111-8111-111111111111';
const KEY = newKey();
const PAGE = newKey();
const PHONE = '+996555123456';
const ID = { id: BOOKING, staffId: STAFF, action: 'done' };

type Handler = (req: Request, context: unknown) => Promise<Response>;
const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const file = path.join(dir, name);
    return statSync(file).isDirectory() ? files(file) : [file];
});
const routes = files(ROUTES).filter((file) => file.endsWith('route.ts')).flatMap((file) => {
    const url = `/${path.relative(path.join(SRC, 'app'), path.dirname(file)).replaceAll('\\', '/')}`;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const module = require(file) as Record<string, Handler>;
    return (['GET', 'POST'] as const).filter((method) => module[method]).map((method) => ({ name: `${method} ${url}`, method, url, run: module[method] }));
});
/** These three are for a tablet that has no key yet, or may have lost it. */
const KEYLESS = ['POST /api/reception/session', 'POST /api/reception/pair', 'POST /api/reception/pair/claim'];
/** The screen of a client: the key of the tablet and the number of that screen. */
const VISITS = ['GET /api/reception/visit', 'GET /api/reception/visit/preview', 'POST /api/reception/visit/join', 'POST /api/reception/visit/close'];
/** The free screen: the key of the tablet is enough. */
const CLOSED = [...KEYLESS, ...VISITS, 'POST /api/reception/door', 'GET /api/reception/day', 'POST /api/reception/lock', 'POST /api/reception/activity'];
const route = (name: string) => routes.find((item) => item.name === name)!;

let tables: Record<string, Row[]>;
let answers: Record<string, (args: Row) => { data?: unknown; error?: { message: string; code?: string } }>;
const calls: Array<{ name: string; args: Row }> = [];
const rpc = jest.fn((name: string, args: Row) => {
    calls.push({ name, args });
    const pending = Promise.resolve({ data: null, error: null, ...answers[name]?.(args) });
    return Object.assign(pending, { abortSignal: () => pending });
});

type Sent = { origin?: string | null; cookie?: string | null; unlock?: string | null; visit?: string | null; page?: string | null; body?: unknown; query?: string };
function call(name: string, { origin = 'http://localhost', cookie = `${DEVICE_COOKIE}=${KEY}`, unlock = UNLOCK, visit = VISIT, page = PAGE, body = {}, query = '' }: Sent = {}) {
    const { method, url, run } = route(name);
    const headers = new Headers({ host: 'localhost', 'Idempotency-Key': uuid(9) });
    if (method === 'GET') headers.set('sec-fetch-site', 'same-origin'); else if (origin) headers.set('origin', origin);
    if (method === 'GET' && origin && origin !== 'http://localhost') headers.set('origin', origin);
    if (cookie) headers.set('cookie', cookie);
    if (unlock) headers.set('x-desk-unlock', unlock);
    if (visit) headers.set('x-desk-visit', visit);
    if (page) headers.set('x-desk-page', page);
    return run(new Request(`http://localhost${url}${query}`, { method, headers, ...(method === 'POST' ? { body: JSON.stringify(body) } : {}) }), { params: Promise.resolve(ID) });
}

beforeEach(() => {
    jest.clearAllMocks();
    calls.length = 0;
    process.env.DESK_PIN_SECRET = SECRET;
    tables = { services: [{ id: SERVICE, branch_id: BRANCH, active: true, duration_min: 30 }] };
    answers = {
        desk_context: ({ p_unlock }) => p_unlock === UNLOCK
            ? { data: { biz_id: BIZ, branch_id: BRANCH, user_id: PERSON, business_name: 'Салон', branch_name: 'Центр', tz: 'Asia/Bishkek' } } : { error: { message: 'DESK_LOCKED', code: 'PT423' } },
        desk_door: () => ({ data: { moved: false, opened: null, over: false, renew: false, seen: null } }),
        desk_visit_context: () => ({ error: { message: 'DESK_VISIT_OVER', code: 'PT423' } }), desk_visit_preview: () => ({ error: { message: 'DESK_VISIT_OVER', code: 'PT423' } }),
        desk_visit_join: () => ({ error: { message: 'DESK_VISIT_OVER', code: 'PT423' } }),
    };
    jest.mocked(getServiceClient).mockReturnValue({ from: strictDb(() => tables), rpc } as never);
});
afterAll(() => { delete process.env.DESK_PIN_SECRET; });

describe('the doors', () => {
    it('knows every route of the folder', () => expect(routes.length).toBe(25));

    it.each(['', 'too short'])('answers 503 everywhere and asks the database nothing when the secret is «%s»', async (secret) => {
        process.env.DESK_PIN_SECRET = secret;
        for (const { name } of routes) expect([name, (await call(name)).status]).toEqual([name, 503]);
        expect(rpc).not.toHaveBeenCalled();
    });

    it.each(['https://evil.example', 'http://localhost.evil.example', 'http://sub.localhost', 'null'])('refuses the Origin %s on every route', async (origin) => {
        for (const { name } of routes) expect([name, (await call(name, { origin })).status]).toEqual([name, 403]);
        expect(rpc).not.toHaveBeenCalled();
    });

    it('refuses a command without an Origin', async () => {
        for (const { name, method } of routes) if (method === 'POST') expect([name, (await call(name, { origin: null })).status]).toEqual([name, 403]);
        expect(rpc).not.toHaveBeenCalled();
        const get = (site?: string) => isOwnOrigin(new Request('http://localhost/', { headers: { host: 'localhost', ...(site ? { 'sec-fetch-site': site } : {}) } }));
        expect([get(), get('same-origin'), get('cross-site'), get('same-site'), get('none')]).toEqual([true, true, false, false, false]);
    });

    it('opens nothing without the key of a tablet, also with the cookies of an account', async () => {
        for (const cookie of [null, 'sb-localhost-auth-token=somebody', `${DEVICE_COOKIE}=short`]) {
            for (const { name } of routes) if (!KEYLESS.includes(name)) expect([name, (await call(name, { cookie })).status]).toEqual([name, 401]);
        }
        expect(rpc).not.toHaveBeenCalled();
    });

    it('does no work without an open screen: the database is asked who opened it, and nothing after that', async () => {
        for (const unlock of [null, uuid(8), 'not-a-number']) {
            for (const { name } of routes.filter((item) => !CLOSED.includes(item.name))) {
                calls.length = 0;
                expect([name, (await call(name, { unlock })).status]).toEqual([name, 423]);
                expect(calls.map((item) => item.name)).toEqual(['desk_context']);
            }
        }
    });

    it('shows a client nothing without the number of their screen, and the number of the team opens no screen of a client', async () => {
        for (const visit of [null, 'not-a-number']) {
            for (const name of VISITS) expect([name, (await call(name, { visit, unlock: UNLOCK })).status]).toEqual([name, 423]);
        }
        expect(rpc).not.toHaveBeenCalled();
        const body = { staff_id: null, service_ids: [SERVICE] };
        for (const name of VISITS) {
            calls.length = 0;
            await call(name, { unlock: null, body, query: `?service_id=${SERVICE}` });
            expect(calls.map(({ name: asked, args }) => [name, asked.startsWith('desk_visit_'), args.p_visit])).toEqual([[name, true, VISIT]]);
        }
    });

    it('never stores an answer', async () => {
        for (const { name } of routes) expect([name, (await call(name)).headers.get('cache-control')]).toEqual([name, 'no-store']);
    });
});

describe('the key of the tablet', () => {
    it('is read by the folder of the desk only, and its routes know no account', () => {
        const own = path.join(SRC, 'lib/reception');
        const code = files(SRC).filter((file) => /\.tsx?$/.test(file) && !file.includes('__tests__') && !file.includes('dictionaries')); // the privacy text names the cookie
        const readers = code.filter((file) => /kezek-desk|DEVICE_COOKIE|readDeviceKey/.test(readFileSync(file, 'utf8')));
        expect(readers.map((file) => path.dirname(file))).toEqual(readers.map(() => own));
        expect(readers.length).toBeGreaterThan(0);
        // Only the routes of /api/reception come through these doors, and they come through no other.
        const doors = code.filter((file) => /\b(deskRoute|deviceRoute|receptionRoute|doorRoute|visitRoute)\b/.test(readFileSync(file, 'utf8')));
        expect(doors.every((file) => path.dirname(file) === own)).toBe(true);
        const work = code.filter((file) => /reception\/(workHttp|screenHttp|doorHttp|visitHttp)'/.test(readFileSync(file, 'utf8')));
        expect(work.every((file) => file.startsWith(ROUTES))).toBe(true);
        for (const file of files(ROUTES)) {
            const imports = [...readFileSync(file, 'utf8').matchAll(/from '([^']+)'/g)].map((match) => match[1]);
            expect(imports.every((name) => /^@\/lib\/reception\/(workHttp|screenHttp|doorHttp|visitHttp)$/.test(name))).toBe(true);
        }
        for (const name of ['access.ts', 'workHttp.ts', 'screenHttp.ts', 'doorHttp.ts', 'visitHttp.ts', 'device.ts']) {
            expect(readFileSync(path.join(own, name), 'utf8')).not.toMatch(/authBiz|requestAuthContext|supabaseHelpers|getUser\(/);
        }
    });

    it('lives in a cookie no script and no other path can see, and is changed by the server', async () => {
        answers.desk_session = () => ({ data: { status: 'ready', rotate: true, people: [{ user_id: PERSON, name: 'Айгуль' }] } });
        const response = await call('POST /api/reception/session');
        const cookie = response.headers.get('set-cookie') ?? '';
        expect(cookie).toMatch(/^__Secure-kezek-desk=[\w-]{43};/);
        for (const part of ['Path=/api/reception', 'HttpOnly', 'Secure', 'SameSite=strict']) expect(cookie.toLowerCase()).toContain(part.toLowerCase());
        const next = /^__Secure-kezek-desk=([\w-]{43});/.exec(cookie)![1];
        expect(next).not.toBe(KEY);
        expect(calls[0].args).toEqual({ p_key_hash: hashKey(KEY), p_next_hash: hashKey(next), p_label: secretLabel(SECRET) });
        // Who may open the work screen is nobody's business in the hall.
        expect(await response.json()).toEqual({ ok: true, data: { status: 'ready', build: null } });
        answers.desk_session = () => ({ data: { status: 'disconnected', reason: 'owner' } });
        expect((await call('POST /api/reception/session')).headers.get('set-cookie')).toMatch(/^__Secure-kezek-desk=;.*Max-Age=0/i);
    });

    it('comes to the tablet that showed the code: the code alone connects nothing, a repeat gets the same key', async () => {
        answers.desk_pair_start = () => ({ data: { expires_at: '2026-12-17T10:00:00Z' } });
        const paired = await call('POST /api/reception/pair', { cookie: null });
        const { data } = await paired.json() as { data: { code: string } };
        expect(readCode(data.code.toLowerCase().replace(/(.{4})/, '$1-'))).toBe(data.code);
        expect(JSON.stringify(calls)).not.toContain(data.code);
        const claim = new RegExp(`^${CLAIM_COOKIE}=([\\w-]{43});`).exec(paired.headers.get('set-cookie') ?? '')![1];
        answers.desk_pair_claim = () => ({ data: 'connected' });
        const first = await call('POST /api/reception/pair/claim', { cookie: `${CLAIM_COOKIE}=${claim}` });
        const again = await call('POST /api/reception/pair/claim', { cookie: `${CLAIM_COOKIE}=${claim}` });
        expect(first.headers.get('set-cookie')).toContain(`${DEVICE_COOKIE}=`);
        expect(again.headers.get('set-cookie')).toBe(first.headers.get('set-cookie'));
        expect(await (await call('POST /api/reception/pair/claim', { cookie: null })).json()).toEqual({ ok: true, data: { status: 'expired' } });
        expect(new Set(Array.from({ length: 200 }, newCode)).size).toBe(200);
        expect([readCode('ACDE FGH'), readCode('ACDEFGH0')]).toEqual([null, null]);
    });
});

describe('the QR', () => {
    const ask = (body: object, over: Sent = {}) => call('POST /api/reception/door', { unlock: null, visit: null, body, ...over });

    it('gets a new code when the page asks for one: the database keeps a keyed hash and the number for the team', async () => {
        const { data } = await (await ask({ code: true, showing: null, active: false })).json() as { data: { code: { code: string; number: number } } };
        expect(data).toMatchObject({ moved: false, opened: null, over: false, renew: false, seen: null });
        expect(readDoorCode(data.code.code)).toBe(data.code.code);
        expect(calls.map(({ name }) => name)).toEqual(['desk_door_code', 'desk_door']);
        expect(calls[0].args).toEqual({ p_key_hash: hashKey(KEY), p_page_hash: hashKey(PAGE), p_code_hash: hashDoorCode(data.code.code, SECRET), p_number: data.code.number });
        expect(JSON.stringify(calls)).not.toContain(data.code.code);
        expect(hashDoorCode(data.code.code, `${SECRET}!`)).not.toBe(calls[0].args.p_code_hash);
    });

    it('is asked about without a new code the rest of the time', async () => {
        const opened = { as: 'client', id: VISIT, name: 'Айгуль', locale: 'ky' };
        answers.desk_door = () => ({ data: { moved: false, opened, over: false, renew: false, seen: 3 } });
        expect(await (await ask({ code: false, showing: null, active: true })).json()).toEqual({ ok: true, data: { moved: false, opened, over: false, renew: false, seen: 3, code: null } });
        expect(calls).toEqual([{ name: 'desk_door', args: { p_key_hash: hashKey(KEY), p_page_hash: hashKey(PAGE), p_showing: null, p_active: true } }]);
    });

    it('another window of the tablet hears only that it is not the door any more', async () => {
        answers.desk_door = () => ({ data: { moved: true } });
        expect(await (await ask({ code: false, showing: null, active: false })).json()).toEqual({ ok: true, data: { moved: true } });
    });

    it.each([[{ page: null }, {}], [{ page: 'short' }, {}], [{}, { code: 'yes' }], [{}, { showing: 'x' }], [{}, { more: 1 }]])('a question that is none asks the database nothing (%j, %j)', async (over, extra) => {
        expect((await ask({ code: false, showing: null, active: false, ...extra }, over)).status).toBe(400);
        expect(rpc).not.toHaveBeenCalled();
    });

    it('is counted in memory: the shared limiter would cost more than the question', async () => {
        await ask({ code: false, showing: null, active: false });
        await call('GET /api/reception/day', { query: '?day=2026-12-17' });
        expect(withRateLimit).not.toHaveBeenCalled();
        expect(checkMemoryRateLimits).toHaveBeenCalledTimes(2);
        jest.mocked(checkMemoryRateLimits).mockReturnValueOnce({ success: false } as never);
        calls.length = 0;
        expect((await ask({ code: false, showing: null, active: false })).status).toBe(429);
        expect(calls).toEqual([]);
    });

    it('is a code that is easy to read and hard to guess, and the number has two digits', () => {
        expect(new Set(Array.from({ length: 300 }, newDoorCode)).size).toBe(300);
        const code = newDoorCode();
        expect(readDoorCode(` ${code.slice(0, 5).toLowerCase()}-${code.slice(5)}`)).toBe(code);
        expect([readDoorCode(code.slice(1)), readDoorCode(`${code}A`), readDoorCode(`0${code.slice(1)}`), readCode(code)]).toEqual([null, null, null, null]);
        expect(Array.from({ length: 300 }, newDoorNumber).every((number) => Number.isInteger(number) && number >= 10 && number <= 99)).toBe(true);
    });
});

describe('the screen of a client', () => {
    const [OTHER, GONE] = [uuid(8), uuid(9)];
    const service = (id: string, over: Row = {}) => ({ id, biz_id: BIZ, branch_id: BRANCH, active: true, name_ru: 'Стрижка', name_ky: null, name_en: null, duration_min: 30, price_from: 500, price_to: 700, ...over });
    const at = { biz_id: BIZ, branch_id: BRANCH, business_name: 'Салон', branch_name: 'Центр', time_zone: 'Asia/Bishkek', name: 'Айгуль', last_service_ids: [SERVICE, GONE] };
    const entry = {
        id: uuid(5), status: 'waiting', eta_start: '2026-12-17T08:20:00Z', people_ahead: 1, booked_ahead: 0, told_by: 'telegram', booking_id: BOOKING, client_id: PERSON, client_name: 'Айгуль Тайная',
        client_phone_masked: '•••• 34 56', staff: { id: STAFF, name: 'Азиз' },
    };

    it('chooses from the services somebody here performs, with the prices of the public page', async () => {
        answers.desk_visit_context = () => ({ data: at });
        tables = {
            services: [service(SERVICE), service(OTHER, { name_ru: 'Никто не делает' }), service(GONE, { active: false })],
            staff: [{ id: STAFF, full_name: 'Азиз', biz_id: BIZ, is_active: true }], service_staff: [{ service_id: SERVICE, staff_id: STAFF, is_active: true }],
        };
        const response = await call('GET /api/reception/visit');
        expect(await response.json()).toEqual({ ok: true, data: {
            name: 'Айгуль', last_service_ids: [SERVICE], masters: [{ id: STAFF, name: 'Азиз', service_ids: [SERVICE] }],
            services: [{ id: SERVICE, name_ru: 'Стрижка', name_ky: null, name_en: null, duration_min: 30, price_from: 500, price_to: 700 }],
        } });
    });

    it('sees the wait of every master for the chosen services', async () => {
        answers.desk_visit_preview = () => ({ data: { available: true, options: [] } });
        const response = await call('GET /api/reception/visit/preview', { query: `?service_id=${SERVICE}&service_id=${OTHER}` });
        expect([response.status, calls]).toEqual([200, [{ name: 'desk_visit_preview', args: { p_key_hash: hashKey(KEY), p_visit: VISIT, p_staff: null, p_service_ids: [SERVICE, OTHER] } }]]);
        for (const query of ['', '?service_id=x', `?${Array.from({ length: 6 }, (_, n) => `service_id=${uuid(n + 1)}`).join('&')}`]) expect((await call('GET /api/reception/visit/preview', { query })).status).toBe(400);
    });

    it('stands in the queue: the master hears it, and nothing about the person comes back to the hall', async () => {
        answers.desk_visit_join = () => ({ data: { entry, replayed: false, notify_event_id: uuid(6) } });
        const response = await call('POST /api/reception/visit/join', { body: { staff_id: STAFF, service_ids: [SERVICE] } });
        expect(calls).toEqual([{ name: 'desk_visit_join', args: { p_key_hash: hashKey(KEY), p_visit: VISIT, p_request_id: uuid(9), p_staff: STAFF, p_service_ids: [SERVICE] } }]);
        expect(await response.json()).toEqual({ ok: true, data: { staff_name: 'Азиз', status: 'waiting', eta_start: '2026-12-17T08:20:00Z', people_ahead: 1, booked_ahead: 0, told_by: 'telegram' } });
        expect(scheduleQueueNotification).toHaveBeenCalledWith(uuid(6));
    });

    it('sends no person, business or branch of its own', async () => {
        for (const extra of [{ client_id: PERSON }, { branch_id: BRANCH }, { client_phone: PHONE }]) {
            expect((await call('POST /api/reception/visit/join', { body: { staff_id: null, service_ids: [SERVICE], ...extra } })).status).toBe(400);
        }
        expect(calls).toEqual([]);
    });

    it.each([['WALK_IN_FULL', 'walk_in_full', 409], ['WALK_IN_ALREADY_QUEUED', 'walk_in_already_queued', 409], ['DESK_VISIT_OVER', 'desk_visit_over', 423]])('%s is said in its own words', async (message, code, status) => {
        answers.desk_visit_join = () => ({ error: { message, code: 'PT409' } });
        const response = await call('POST /api/reception/visit/join', { body: { staff_id: null, service_ids: [SERVICE] } });
        expect([response.status, (await response.json() as { error: string }).error]).toEqual([status, code]);
        expect(scheduleQueueNotification).not.toHaveBeenCalled();
    });
});

describe('the open screen', () => {
    it('sends every command through the desk with the hash of the key, the number of the screen and the person who opened it', async () => {
        for (const { name } of routes.filter((item) => !CLOSED.includes(item.name))) {
            calls.length = 0;
            await call(name, { query: '?day=2026-12-17' }).catch(() => undefined);
            for (const { name: asked, args } of calls) {
                expect([name, asked]).toEqual([name, expect.stringMatching(/^desk_(context|command)$/)]);
                expect(args).toMatchObject({ p_key_hash: hashKey(KEY), p_unlock: UNLOCK });
                expect(JSON.stringify(args)).not.toContain(KEY);
            }
        }
    });

    it('the wish of a client is read on the opened booking, not in the list that stands at the counter', async () => {
        const start = new Date(Date.now() + 86_400_000);
        const day = start.toLocaleDateString('en-CA', { timeZone: 'Asia/Bishkek' });
        tables = {
            bookings: [{
                id: BOOKING, biz_id: BIZ, branch_id: BRANCH, status: 'confirmed', start_at: start.toISOString(), end_at: new Date(start.getTime() + 3_600_000).toISOString(), staff_id: STAFF,
                client_id: null, client_name: 'Нурия', client_phone: PHONE, client_note: 'Длинные волосы', source: null,
                services: { name_ru: 'Стрижка', name_ky: null, name_en: null }, staff: { full_name: 'Айгуль', user_id: null }, booking_services: [],
            }],
            business_sections: [],
        };
        const history = () => ({ data: { created_at: start.toISOString(), events: [], request: null, actions: {} } });
        Object.assign(answers, { booking_history: history, desk_command: history });
        const list = await call('GET /api/reception/bookings', { query: `?day=${day}` });
        expect(list.status).toBe(200);
        const { data } = await list.json() as { data: { bookings: Array<{ id: string; client_name: string; client_note: string | null }> } };
        expect(data.bookings).toEqual([expect.objectContaining({ id: BOOKING, client_name: 'Нурия', client_note: null })]);
        const card = await call('GET /api/reception/bookings/[id]');
        expect((await card.json() as { data: object }).data).toMatchObject({ id: BOOKING, client_note: 'Длинные волосы' });
    });

    it('books in its own branch, whatever the request says', async () => {
        answers.desk_command = () => ({ data: { booking_id: BOOKING, replayed: false, outcome: 'created' } });
        const body = { service_id: SERVICE, staff_id: STAFF, start_at: '2026-12-18T05:00:00Z', client_name: 'Нурия', client_phone: PHONE };
        for (const extra of [{ branch_id: uuid(8) }, { biz_id: uuid(8) }, { actor_id: uuid(8) }]) {
            expect((await call('POST /api/reception/bookings', { body: { ...body, ...extra } })).status).toBe(400);
        }
        expect(calls.filter(({ name }) => name === 'desk_command')).toEqual([]);
        await call('POST /api/reception/bookings', { body });
        const sent = calls.find(({ name }) => name === 'desk_command')!;
        expect(sent.args.p_command).toBe('create_internal_booking_request');
        expect(JSON.stringify(sent.args)).toContain(BRANCH);
        // A service of another branch is not found.
        tables.services[0].branch_id = uuid(8);
        expect((await call('POST /api/reception/bookings', { body })).status).toBe(400);
    });

    it('«Готово, следующий» goes through the desk with the person the button named', async () => {
        answers.desk_command = () => ({ data: { entry: null, changed: false, moved: false, conflict: null, notify_event_id: null } });
        const name = 'POST /api/reception/queue/staff/[staffId]/call-next';
        await call(name, { body: { finish_id: uuid(7), entry_id: uuid(8) } });
        const sent = calls.find((item) => item.name === 'desk_command')!;
        expect(sent.args).toMatchObject({ p_command: 'walk_in_call_next', p_args: { p_staff_id: STAFF, p_finish: uuid(7), p_expected: uuid(8) } });
        calls.length = 0;
        expect((await call(name, { body: { finish_id: uuid(7), actor_id: uuid(8) } })).status).toBe(400);
        expect(calls.filter((item) => item.name === 'desk_command')).toEqual([]);
    });

    it.each([['DESK_LOCKED', 423, 'desk_locked'], ['DESK_DEVICE', 401, 'desk_disconnected'], ['DESK_OFF', 403, 'desk_off'], ['DESK_BLOCKED', 403, 'desk_blocked']])('a command refused with %s in its transaction tells the screen so, not «could not be saved»', async (message, status, code) => {
        answers.desk_command = () => ({ error: { message, code: 'PT423' } });
        const response = await call('POST /api/reception/bookings/[id]/cancel', { body: { reason_code: 'mistake' } });
        expect([response.status, (await response.json() as { error: string }).error]).toEqual([status, code]);
    });
});

it('a code, a key, a number of a client and a name never reach a log, also when the database fails', async () => {
    answers.desk_pair_start = () => ({ data: { expires_at: '2026-12-17T10:00:00Z' } });
    const { data } = await (await call('POST /api/reception/pair')).json() as { data: { code: string } };
    const door = await (await call('POST /api/reception/door', { body: { code: true, showing: null, active: false } })).json() as { data: { code: { code: string } } };
    const printed: unknown[] = [];
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => jest.spyOn(console, level).mockImplementation((...args) => { printed.push(args); }));
    const broken = () => ({ error: { message: 'connection lost', code: '08006' } });
    answers = {
        ...answers, desk_command: broken, desk_session: broken, desk_pair_claim: broken, desk_locked_day: broken, desk_lock: broken, desk_activity: broken, desk_door: broken, desk_door_code: broken,
        desk_visit_context: broken, desk_visit_preview: broken, desk_visit_join: broken, desk_visit_close: broken,
    };
    const body = { service_id: SERVICE, staff_id: STAFF, start_at: '2026-12-18T05:00:00Z', client_name: 'Тайная Гостья', client_phone: PHONE };
    const bodies: Record<string, object> = {
        'POST /api/reception/door': { code: true, showing: null, active: false }, 'POST /api/reception/visit/join': { staff_id: null, service_ids: [SERVICE] },
        'POST /api/reception/bookings': { service_id: SERVICE, staff_id: STAFF, start_at: body.start_at, client_name: body.client_name, client_phone: PHONE },
    };
    for (const { name } of routes) {
        const text = await (await call(name, { body: bodies[name] ?? body, query: `?day=2026-12-17&service_id=${SERVICE}` })).text();
        expect(text).not.toContain('connection lost');
    }
    spies.forEach((spy) => spy.mockRestore());
    const logged = JSON.stringify([printed, ...[logError, logWarn, logDebug].map((log) => jest.mocked(log).mock.calls)], (_key, value) => value instanceof Error ? { message: value.message, ...value } : value);
    expect(logged).toContain('connection lost');
    for (const secret of [data.code, door.data.code.code, KEY, PAGE, hashKey(KEY), PHONE, 'Тайная', SECRET]) expect(logged).not.toContain(secret);
});

describe('the letters to the owner', () => {
    const owner = { locale: 'ru', canReceiveEmail: true, emails: ['owner@example.test'], canReceiveTelegram: true, telegramId: 5 };
    const names = () => calls.map(({ name }) => name);
    beforeEach(() => {
        tables.businesses = [{ id: BIZ, name: 'Салон', owner_id: PERSON }];
        answers.desk_notices_claim = () => ({ data: [{ id: uuid(7), biz_id: BIZ, action: 'key_copied', attempts: 1 }] });
        jest.mocked(getRecipient).mockResolvedValue(owner as never);
        jest.mocked(sendEmail).mockResolvedValue(undefined as never);
        jest.mocked(sendTelegram).mockResolvedValue(undefined as never);
    });

    it.each([['ru', 'подключите его заново'], ['ky', 'кайра туташтырыңыз'], ['en', 'connect it again']])('a tablet disconnected for safety, in %s: what to do and where, and nobody is named', async (locale, what) => {
        jest.mocked(getRecipient).mockResolvedValue({ ...owner, locale } as never);
        expect(await runDeskNotices()).toEqual({ claimed: 1, sent: 1, errors: 0 });
        const { text } = jest.mocked(sendEmail).mock.calls[0][0];
        expect(text).toContain(what);
        expect(text).toMatch(/\/dashboard\/reception$/);
        expect(text).not.toMatch(/\{\w+\}|Айгуль|\+996/);
        expect(names()).toEqual(['desk_notices_claim', 'desk_notice_sent']);
    });

    it('is done with one channel, and stays due when no channel took it', async () => {
        jest.mocked(sendEmail).mockRejectedValue(new Error('no'));
        expect(await runDeskNotices()).toEqual({ claimed: 1, sent: 1, errors: 0 });
        jest.mocked(sendTelegram).mockRejectedValue(new Error('no'));
        calls.length = 0;
        expect(await runDeskNotices()).toEqual({ claimed: 1, sent: 0, errors: 1 });
        expect(names()).toEqual(['desk_notices_claim']);
    });

    it('is sent after a tablet has been connected, and after a session that says one is due', async () => {
        const { after } = jest.requireMock('next/server') as { after: jest.Mock };
        answers.desk_pair_claim = () => ({ data: 'connected' });
        await call('POST /api/reception/pair/claim', { cookie: `${CLAIM_COOKIE}=${newKey()}` });
        expect(after).toHaveBeenCalledTimes(1);
        answers.desk_session = () => ({ data: { status: 'blocked', rotate: false, tell: true, device_name: 'Планшет' } });
        expect(await (await call('POST /api/reception/session')).json()).toEqual({ ok: true, data: { status: 'blocked', device_name: 'Планшет', build: null } });
        expect(after).toHaveBeenCalledTimes(2);
        answers.desk_session = () => ({ data: { status: 'blocked', rotate: false, tell: false } });
        await call('POST /api/reception/session');
        expect(after).toHaveBeenCalledTimes(2);
    });
});

it.each([[undefined, SECRET, false], ['1', SECRET, false], ['true', '', false], ['true', SECRET, true]])('the public promise: RECEPTION_LAUNCHED=%s', async (flag, secret, shown) => {
    const { receptionLaunched } = await import('@/lib/reception/config');
    process.env.DESK_PIN_SECRET = secret;
    if (flag) process.env.RECEPTION_LAUNCHED = flag; else delete process.env.RECEPTION_LAUNCHED;
    expect(receptionLaunched()).toBe(shown);
    delete process.env.RECEPTION_LAUNCHED;
    const page = readFileSync(path.join(SRC, 'app/pricing/page.tsx'), 'utf8');
    // The public tariffs do not promise the desk until it is launched (docs/AUDIT_2026-12-21.md U12).
    expect(page).not.toMatch(/receptionLaunched|pricing\.facts\.reception/);
});

describe('the accounts', () => {
    const json = (method: string, body?: unknown) => new Request('http://localhost/api', { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });

    it('the owner\'s commands name the business and the person of the session, and a refusal of the database is a refusal', async () => {
        const { PUT } = await import('@/app/api/dashboard/reception/people/route');
        const { PATCH } = await import('@/app/api/dashboard/reception/devices/[id]/route');
        const { POST: approve } = await import('@/app/api/dashboard/reception/pairing/approve/route');
        const send = () => [
            PUT(json('PUT', { branch_id: BRANCH, user_ids: [PERSON], on: true })),
            PATCH(json('PATCH', { action: 'disconnect' }), { params: Promise.resolve({ id: BOOKING }) }), approve(json('POST', { code: newCode(), branch_id: BRANCH, name: 'Планшет' })),
        ];
        expect((await Promise.all(send())).map(({ status }) => status)).toEqual([200, 200, 200]);
        for (const { args } of calls) expect(args).toMatchObject({ p_biz: 'biz', p_actor: 'owner' });
        const refused = () => ({ error: { message: 'DESK_OWNER_ONLY', code: '42501' } });
        answers = { set_desk_people: refused, desk_device_change: refused, desk_pair_approve: refused };
        expect((await Promise.all(send())).map(({ status }) => status)).toEqual([403, 403, 403]);
        // Without the secret a tablet can still be disconnected.
        process.env.DESK_PIN_SECRET = '';
        answers = {};
        expect((await Promise.all(send())).map(({ status }) => status)).toEqual([503, 200, 503]);
    });
});

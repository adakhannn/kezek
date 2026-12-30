/** POST /api/keep-cookies: the server's copies of what the pages have written, for an iPhone that forgets it in a week (B-118). */
import { cookies } from 'next/headers';

import { POST } from '@/app/api/keep-cookies/route';
import { mendedCookies } from '@/lib/keptCookies';

jest.mock('next/headers', () => ({ cookies: jest.fn(), headers: jest.fn(async () => new Headers()) }));

const NOW = new Date('2026-12-31T06:00:00Z');
const seconds = (date: string) => new Date(date).getTime() / 1000;
const ID = '3f0c1d5e-0000-4000-8000-00000000000a';
const DAY = 24 * 60 * 60;
const VIEWER = JSON.stringify([1, ID, 'Айгуль', 'b', null, 'women']);
const ALL = {
    kezek_lang: 'ky', kezek_audience: 'women', kezek_viewer: VIEWER,
    kezek_guest_visit: `${ID}~${seconds('2027-01-10T06:00:00Z')}`, kezek_visit_ahead: `${ID}~${seconds('2027-01-05T06:00:00Z')}`,
};
/** A guest's visit stays two weeks after its end: the salon may have moved it. */
const DAYS = { kezek_lang: 365, kezek_audience: 365, kezek_guest_visit: 24, kezek_viewer: 90, kezek_visit_ahead: 5 };

async function keep(jar: Record<string, string>, address = 'https://kelchi.test/api/keep-cookies') {
    jest.mocked(cookies).mockResolvedValue({ get: (name: string) => (name in jar ? { name, value: jar[name] } : undefined) } as never);
    const response = await POST(new Request(address, { method: 'POST' }));
    expect(response.status).toBe(204);
    expect(response.headers.get('cache-control')).toBe('no-store');
    await expect(response.text()).resolves.toBe('');
    return response.headers.getSetCookie();
}
const mend = (jar: Record<string, string>) => mendedCookies((name) => jar[name], true);
const copied = (jar: Record<string, string>) => Object.fromEntries(Object.entries(jar).map(([name, value]) => [`${name}_kept`, value]));

beforeEach(() => jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] }));
afterEach(() => jest.useRealTimers());

test('each cookie gets a copy for as long as it is meant, closed to the scripts of the page; the cookies themselves are not touched', async () => {
    const copies = await keep(ALL);
    expect(Object.fromEntries(copies.map((copy) => [copy.split('=')[0], Number(/Max-Age=(\d+)/.exec(copy)?.[1]) / DAY])))
        .toEqual(Object.fromEntries(Object.entries(DAYS).map(([name, days]) => [`${name}_kept`, days])));
    expect(copies.find((copy) => copy.startsWith('kezek_viewer_kept='))).toContain(`kezek_viewer_kept=${encodeURIComponent(VIEWER)};`);
    for (const copy of copies) expect(copy).toMatch(/Path=\/;.*Secure; HttpOnly; SameSite=lax/);
});

test('a cookie that was taken away, or is over, takes its copy with it', async () => {
    const copies = await keep({ kezek_lang: 'ky', kezek_viewer_kept: VIEWER, kezek_visit_ahead: `${ID}~${seconds('2026-12-31T05:00:00Z')}`, kezek_visit_ahead_kept: 'x' });
    expect(copies.map((copy) => copy.split(';')[0])).toEqual(['kezek_lang_kept=ky', 'kezek_viewer_kept=', 'kezek_visit_ahead_kept=']);
    for (const copy of copies.slice(1)) expect(copy).toMatch(/Path=\/;.*Max-Age=0/);
});

test('the mark of a cookie that was taken away takes the copy, and stays: the page may have written the cookie again since it asked', async () => {
    const copies = await keep({ kezek_viewer: '-', kezek_viewer_kept: VIEWER, kezek_guest_visit: '-', kezek_guest_visit_kept: 'x', kezek_audience: '-' });
    expect(copies.map((copy) => copy.split(';')[0])).toEqual(['kezek_guest_visit_kept=', 'kezek_viewer_kept=']);
    for (const copy of copies) expect(copy).toMatch(/Path=\/;.*Max-Age=0/);
});

test('no other cookie is copied, above all not the session', async () => {
    await expect(keep({ 'sb-test-auth-token': 'x', kezek_staff_id: ID, _ym_uid: '1' })).resolves.toEqual([]);
});

test('on the laptop, without https, they are written without Secure', async () => {
    const [copy] = await keep({ kezek_lang: 'ky' }, 'http://localhost:3000/api/keep-cookies');
    expect(copy).not.toContain('Secure');
});

test('a copy that is there already is not written again', async () => {
    await expect(keep({ ...ALL, ...copied(ALL) })).resolves.toEqual([]);
    const copies = await keep({ ...ALL, ...copied(ALL), kezek_lang: 'en' });
    expect(copies.map((copy) => copy.split(';')[0])).toEqual(['kezek_lang_kept=en']);
});

describe('a page opened anew', () => {
    test('what the browser has forgotten comes back from the copies, readable for the page and with a time of its own', () => {
        const restored = mend(copied(ALL));
        expect(Object.fromEntries(restored.map(({ name, value }) => [name, value]))).toEqual(ALL);
        expect(Object.fromEntries(restored.map(({ name, options }) => [name, Number(options.maxAge) / DAY]))).toEqual(DAYS);
        for (const { options } of restored) expect(options).toEqual({ path: '/', maxAge: expect.any(Number), sameSite: 'lax', secure: true });
    });

    test('what has no copy gets it: it was written before there were copies, or the question of the page was lost', () => {
        const copies = mend({ kezek_lang: 'ky', kezek_audience_kept: 'women' });
        expect(copies.map(({ name, value, options }) => [name, value, Boolean(options.httpOnly)])).toEqual([['kezek_audience', 'women', false], ['kezek_lang_kept', 'ky', true]]);
    });

    test('the copy never takes back what the browser says itself: it follows', () => {
        const changes = mend({ ...ALL, ...copied(ALL), kezek_lang_kept: 'ru', kezek_audience_kept: 'men' });
        expect(changes.map(({ name, value }) => [name, value])).toEqual([['kezek_lang_kept', 'ky'], ['kezek_audience_kept', 'women']]);
    });

    test('what was taken away does not come back, though the question about its copy was lost; the mark goes with it', () => {
        const changes = mend({ kezek_guest_visit: '-', kezek_guest_visit_kept: ALL.kezek_guest_visit, kezek_audience: '-' });
        expect(changes.map(({ name, value, options }) => [name, value, options.maxAge])).toEqual([['kezek_audience', '', 0], ['kezek_guest_visit', '', 0], ['kezek_guest_visit_kept', '', 0]]);
    });

    test('nothing that is over returns, and its copy goes', () => {
        const over = { kezek_guest_visit_kept: `${ID}~${seconds('2026-12-10T06:00:00Z')}`, kezek_visit_ahead_kept: `${ID}~${seconds('2026-12-31T05:00:00Z')}` };
        expect(mend(over).map(({ name, value, options }) => [name, value, options.maxAge])).toEqual(Object.keys(over).map((name) => [name, '', 0]));
        expect(mend({})).toEqual([]);
    });
});

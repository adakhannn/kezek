/** @jest-environment jsdom */
import {
    VIEWER_COOKIE,
    VISIT_AHEAD_COOKIE,
    bookingAheadUntil,
    forgetVisitAhead,
    rememberViewer,
    rememberVisitAhead,
    viewerFromText,
    viewerToText,
    visitAheadUntil,
    type RememberedViewer,
} from '@/lib/viewerMemory';

// What the browser remembers about its signed-in person, to draw the next page at once (W-007).
const [ME, STRANGER] = [1, 2].map((n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`);
const NOW = new Date('2026-12-31T06:00:00Z');
const HOUR = 60 * 60_000;
const viewer = (extra: Partial<RememberedViewer> = {}): RememberedViewer => ({
    userId: ME, accountLabel: 'Айгуль', reminder: null, audience: null,
    roles: { hasDashboard: false, hasStaff: false, hasAdministrator: false, hasCabinet: true, hasAdmin: false }, ...extra,
});

let written: string[];
const kept = (name: string) => decodeURIComponent(document.cookie.split('; ').find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1) ?? '');
/** The mark of a cookie that was taken away (lib/lastingCookies). */
const TAKEN = '-';

beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
    for (const name of [VIEWER_COOKIE, VISIT_AHEAD_COOKIE]) document.cookie = `${name}=; path=/; max-age=0`;
    written = [];
    const real = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie')!;
    Object.defineProperty(document, 'cookie', { configurable: true, get: () => real.get!.call(document), set: (value: string) => { written.push(value); real.set!.call(document, value); } });
});
afterEach(() => {
    delete (document as { cookie?: unknown }).cookie;
    jest.useRealTimers();
});

describe('who is signed in', () => {
    test('comes back as it was, whatever they have here', () => {
        for (const role of ['hasDashboard', 'hasStaff', 'hasAdministrator', 'hasAdmin'] as const) {
            const with1 = viewer({ roles: { ...viewer().roles, [role]: true }, reminder: 'telegram', audience: 'women' });
            expect(viewerFromText(viewerToText(with1))).toEqual(with1);
        }
        const all = viewer({ accountLabel: null, reminder: 'name', audience: 'all', roles: { hasDashboard: true, hasStaff: true, hasAdministrator: true, hasCabinet: true, hasAdmin: true } });
        expect(viewerFromText(viewerToText(all))).toEqual(all);
    });

    test('one state is one text; anything that the page shows makes another', () => {
        const same = viewerToText(viewer());
        expect(viewerToText(viewerFromText(same)!)).toBe(same);
        const others = [
            viewer({ userId: STRANGER }), viewer({ accountLabel: 'Айгүл' }), viewer({ reminder: 'name' }), viewer({ audience: 'men' }),
            ...(['hasDashboard', 'hasStaff', 'hasAdministrator', 'hasAdmin'] as const).map((role) => viewer({ roles: { ...viewer().roles, [role]: true } })),
        ].map(viewerToText);
        expect(new Set([same, ...others]).size).toBe(others.length + 1);
    });

    test('a long name is cut to what the header has room for, never through a letter', () => {
        const long = viewerToText(viewer({ accountLabel: '👩‍🎨'.repeat(40) }));
        expect(Array.from(viewerFromText(long)!.accountLabel!)).toHaveLength(60);
        expect(viewerToText(viewerFromText(long)!)).toBe(long);
        // Four letters of UTF-8 a sign, twice as long again in a cookie: far from the 4096 bytes that a browser keeps.
        expect(encodeURIComponent(long).length).toBeLessThan(1_000);
    });

    test.each([
        undefined, '', TAKEN, 'x', '{}', '[]', 'null', '[1]', JSON.stringify([0, ME, 'Айгуль', '', null, null]), JSON.stringify([1, 'me', 'Айгуль', '', null, null]),
        JSON.stringify([1, ME, 'Айгуль', 7, null, null]), JSON.stringify([1, null, 'Айгуль', '', null, null]),
    ])('what this version has not written is nothing: %s', (text) => expect(viewerFromText(text)).toBeNull());

    test('an unknown word in a field is no word', () => {
        expect(viewerFromText(JSON.stringify([1, ME, { a: 1 }, 'xyz', 'phone', 'kids']))).toEqual(viewer({ accountLabel: null }));
    });

    test('is kept for three months from the last page; a guest gets no cookie, and nobody signed in means nothing is remembered', () => {
        const text = viewerToText(viewer());
        rememberViewer(text);
        expect(kept(VIEWER_COOKIE)).toBe(text);
        expect(written[0]).toBe(`${VIEWER_COOKIE}=${encodeURIComponent(text)}; path=/; max-age=${90 * 24 * 60 * 60}; SameSite=Lax`);
        rememberVisitAhead(ME, NOW.getTime() + HOUR);
        rememberViewer(null);
        expect([kept(VIEWER_COOKIE), kept(VISIT_AHEAD_COOKIE)]).toEqual([TAKEN, TAKEN]);
        written.length = 0;
        rememberViewer(null);
        expect(written).toEqual([]);
    });
});

describe('a visit ahead', () => {
    const until = (user = ME) => visitAheadUntil(kept(VISIT_AHEAD_COOKIE), user);

    test('is remembered until its time and only for its account', () => {
        rememberVisitAhead(ME, NOW.getTime() + 2 * HOUR);
        expect(until()).toBe(NOW.getTime() + 2 * HOUR);
        expect(until(STRANGER)).toBe(0);
        expect(written[0]).toContain('; max-age=7200;');
        rememberVisitAhead(ME, null);
        expect(kept(VISIT_AHEAD_COOKIE)).toBe(TAKEN);
        expect(until()).toBe(0);
    });

    test('the later of two stays; that of somebody else does not', () => {
        rememberVisitAhead(ME, NOW.getTime() + 5 * HOUR);
        rememberVisitAhead(ME, NOW.getTime() + HOUR);
        expect(until()).toBe(NOW.getTime() + 5 * HOUR);
        rememberVisitAhead(STRANGER, NOW.getTime() + HOUR);
        expect(until(STRANGER)).toBe(NOW.getTime() + HOUR);
        expect(until()).toBe(0);
    });

    test('one that is over is not written, and takes nothing away', () => {
        rememberVisitAhead(ME, NOW.getTime() - HOUR);
        expect(document.cookie).toBe('');
        rememberVisitAhead(ME, NOW.getTime() + HOUR);
        rememberVisitAhead(ME, NOW.getTime() - HOUR);
        expect(until()).toBe(NOW.getTime() + HOUR);
    });

    test('a cancelled one is forgotten, another one is not', () => {
        const [first, second] = ['2026-12-31T10:00:00Z', '2027-01-04T04:30:00.500Z'].map((startAt) => bookingAheadUntil(startAt));
        expect(first).toBe(Date.parse('2026-12-31T11:00:00Z'));
        rememberVisitAhead(ME, second);
        forgetVisitAhead(ME, first);
        forgetVisitAhead(STRANGER, second);
        expect(until()).toBeGreaterThan(0);
        forgetVisitAhead(ME, second);
        expect(kept(VISIT_AHEAD_COOKIE)).toBe(TAKEN);
        expect(until()).toBe(0);
    });

    test.each([null, '', TAKEN, ME, `${ME}~`, `${ME}~soon`, `${ME}~-5`, `${ME}~999999999999`])('what this page has not written is no visit: %s', (text) => {
        expect(visitAheadUntil(text, ME)).toBe(0);
    });
});

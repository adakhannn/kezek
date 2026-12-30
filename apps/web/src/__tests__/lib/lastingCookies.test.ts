/** @jest-environment jsdom */
import { readCookie, writeLastingCookie } from '@/lib/lastingCookies';

// An iPhone forgets in a week what a page has written, so the server is asked for a copy (B-118).
const YEAR = 365 * 24 * 60 * 60;
let asked: { was: string; arrive: () => void; fail: () => void }[];
const settle = async () => { for (let n = 0; n < 5; n += 1) await Promise.resolve(); };

beforeEach(() => {
    for (const name of ['kezek_lang', 'kezek_audience']) document.cookie = `${name}=; path=/; max-age=0`;
    asked = [];
    global.fetch = jest.fn((url: string, init: RequestInit) => {
        expect([url, init]).toEqual(['/api/keep-cookies', { method: 'POST' }]);
        return new Promise((resolve, reject) => { asked.push({ was: document.cookie, arrive: () => resolve({ ok: true }), fail: () => reject(new TypeError('Failed to fetch')) }); });
    }) as unknown as typeof fetch;
});
afterEach(async () => {
    asked.at(-1)?.arrive();
    await settle();
});

test('works at once, and one question is enough for what is written in the same breath', async () => {
    writeLastingCookie('kezek_lang', 'ky', YEAR);
    writeLastingCookie('kezek_audience', 'women', YEAR);
    expect([readCookie('kezek_lang'), readCookie('kezek_audience')]).toEqual(['ky', 'women']);
    await settle();
    expect(asked.map(({ was }) => was)).toEqual(['kezek_lang=ky; kezek_audience=women']);
    asked[0].arrive();
    await settle();
    expect(asked).toHaveLength(1);
});

test('nothing has changed: nothing is written, and nobody is asked', async () => {
    document.cookie = 'kezek_lang=ky; path=/';
    const set = jest.spyOn(document, 'cookie', 'set');
    writeLastingCookie('kezek_lang', 'ky', YEAR);
    writeLastingCookie('kezek_audience', '', 0);
    await settle();
    expect(set).not.toHaveBeenCalled();
    expect(asked).toEqual([]);
    set.mockRestore();
});

test('whatever is written or taken away while an answer is on its way is asked for after it, once', async () => {
    writeLastingCookie('kezek_lang', 'ky', YEAR);
    await settle();
    writeLastingCookie('kezek_lang', 'en', YEAR);
    writeLastingCookie('kezek_audience', 'men', YEAR);
    writeLastingCookie('kezek_audience', '', 0);
    writeLastingCookie('kezek_lang', 'ru', YEAR);
    await settle();
    expect(asked).toHaveLength(1);
    asked[0].arrive();
    await settle();
    expect(asked.map(({ was }) => was)).toEqual(['kezek_lang=ky', 'kezek_lang=ru; kezek_audience=-']);
    asked[1].arrive();
    await settle();
    expect(asked).toHaveLength(2);
    expect([readCookie('kezek_lang'), readCookie('kezek_audience')]).toEqual(['ru', '']);
});

test('what was taken away leaves a mark: this browser has not forgotten it, though the question about its copy may be lost', async () => {
    document.cookie = 'kezek_audience=men; path=/';
    writeLastingCookie('kezek_audience', '', 0);
    await settle();
    expect(document.cookie).toBe('kezek_audience=-');
    asked[0].fail();
    await settle();
    // Once more: it is gone already, and nobody is asked.
    writeLastingCookie('kezek_audience', '', 0);
    writeLastingCookie('kezek_audience', 'women', -1);
    await settle();
    expect(asked).toHaveLength(1);
    writeLastingCookie('kezek_audience', 'women', YEAR);
    expect(document.cookie).toBe('kezek_audience=women');
});

test('without a connection the cookie is there all the same, and the next change asks again', async () => {
    writeLastingCookie('kezek_lang', 'ky', YEAR);
    await settle();
    asked[0].fail();
    await settle();
    expect(readCookie('kezek_lang')).toBe('ky');
    writeLastingCookie('kezek_audience', 'men', YEAR);
    await settle();
    expect(asked[1].was).toBe('kezek_lang=ky; kezek_audience=men');
});

test('a value comes back as it was written, and one that cannot be read is none', () => {
    writeLastingCookie('kezek_audience', '[1,"Айгуль; =%"]', YEAR);
    expect(readCookie('kezek_audience')).toBe('[1,"Айгуль; =%"]');
    document.cookie = 'kezek_lang=%E0%A4%A; path=/';
    expect(readCookie('kezek_lang')).toBe('');
});

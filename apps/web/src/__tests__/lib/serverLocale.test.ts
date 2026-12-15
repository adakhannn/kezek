/** @jest-environment node */
import { getServerLocale, getT } from '@/app/_components/i18n/server';

// The language of the first server render: the visitor's cookie, then the browser, then Russian.
let cookieValue: string | undefined;
let acceptLanguage: string | null;
jest.mock('next/headers', () => ({
    cookies: async () => ({ get: () => (cookieValue ? { value: cookieValue } : undefined) }),
    headers: async () => ({ get: (name: string) => (name === 'accept-language' ? acceptLanguage : null) }),
}));

test.each([
    ['ky', 'en-US,en;q=0.9', 'ky'],
    [undefined, 'ky-KG,ky;q=0.9,ru;q=0.8', 'ky'],
    [undefined, 'en-US,en;q=0.9,ru;q=0.8', 'en'],
    // The first language only, like navigator.language on the client: the two must agree at hydration.
    [undefined, 'de-DE,de;q=0.9,en;q=0.8', 'ru'],
    [undefined, null, 'ru'],
])('cookie %s, Accept-Language %s: %s', async (cookie, header, expected) => {
    cookieValue = cookie;
    acceptLanguage = header;
    expect(await getServerLocale()).toBe(expected);
    expect((await getT())('header.language')).toBe({ ky: 'Тил', ru: 'Язык', en: 'Language' }[expected]);
});

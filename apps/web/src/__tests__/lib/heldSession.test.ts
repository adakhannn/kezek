/** What a browser says about its own session (lib/heldSession): read by the middleware and by the page, asked of nobody. */
import { AUTH_COOKIE, ME, STRANGER, cookieOf, sessionOf, tokenOf } from '@/__tests__/helpers/heldSession';
import { opensAnew, readHeldSession, recallViewer, tokenUserId } from '@/lib/heldSession';
import { viewerToText } from '@/lib/viewerMemory';

const reader = (jar: Record<string, string>) => (name: string) => jar[name];
const memory = {
    userId: ME, accountLabel: 'Айгуль', reminder: null, audience: null,
    roles: { hasDashboard: true, hasStaff: false, hasAdministrator: false, hasCabinet: true, hasAdmin: false },
};

test('tells whose session it is and when it ends; a long one comes in parts, and an old browser holds it as it is', async () => {
    const session = sessionOf(ME);
    const told = { userId: ME, expiresAt: session.expires_at * 1000 };
    const text = cookieOf(session);
    await expect(readHeldSession(reader({ [AUTH_COOKIE]: text }))).resolves.toEqual(told);
    await expect(readHeldSession(reader({ [`${AUTH_COOKIE}.0`]: text.slice(0, 90), [`${AUTH_COOKIE}.1`]: text.slice(90) }))).resolves.toEqual(told);
    await expect(readHeldSession(reader({ [AUTH_COOKIE]: JSON.stringify(session) }))).resolves.toEqual(told);
});

test('a session that does not say when it ends has run out', async () => {
    await expect(readHeldSession(reader({ [AUTH_COOKIE]: cookieOf({ access_token: tokenOf(ME) }) }))).resolves.toEqual({ userId: ME, expiresAt: 0 });
});

test.each<[string, Record<string, string>]>([
    ['nothing is held', {}],
    ['another project', { 'sb-other-auth-token': cookieOf(sessionOf(ME)) }],
    ['a sign-in under way', { [`${AUTH_COOKIE}-code-verifier`]: 'x' }],
    ['not a session', { [AUTH_COOKIE]: 'base64-%%%' }],
    ['a token without an account', { [AUTH_COOKIE]: cookieOf({ ...sessionOf(ME), access_token: 'a.b.c' }) }],
])('%s: nobody', async (_name, jar) => {
    await expect(readHeldSession(reader(jar))).resolves.toBeNull();
});

test('a token names an account by its id or nobody', () => {
    expect(tokenUserId(tokenOf(ME))).toBe(ME);
    for (const token of [null, undefined, '', 'x', 'h.%%%.s', tokenOf("x' or 1=1")]) expect(tokenUserId(token)).toBeNull();
});

test('the memory is recalled for the person of the session only, with the end of the session', async () => {
    const session = sessionOf(ME);
    const jar = { [AUTH_COOKIE]: cookieOf(session), kezek_viewer: viewerToText(memory) };
    await expect(recallViewer(reader(jar))).resolves.toEqual({ memory, expiresAt: session.expires_at * 1000 });
    await expect(recallViewer(reader({ ...jar, [AUTH_COOKIE]: cookieOf(sessionOf(STRANGER)) }))).resolves.toBeNull();
    await expect(recallViewer(reader({ kezek_viewer: jar.kezek_viewer }))).resolves.toBeNull();
    await expect(recallViewer(reader({ [AUTH_COOKIE]: jar[AUTH_COOKIE] }))).resolves.toBeNull();
});

test('a page is opened anew when the browser says that it loads a document', () => {
    expect(opensAnew(new Headers({ 'sec-fetch-dest': 'document' }))).toBe(true);
    for (const dest of ['empty', 'iframe']) expect(opensAnew(new Headers({ 'sec-fetch-dest': dest, accept: 'text/html' }))).toBe(false);
});

test('an iPhone before iOS 16.4 does not say it: it asks for text/html when it opens a page, and Next inside an open tab does not', () => {
    expect(opensAnew(new Headers({ accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' }))).toBe(true);
    expect(opensAnew(new Headers({ accept: '*/*' }))).toBe(false);
    expect(opensAnew(new Headers())).toBe(false);
});

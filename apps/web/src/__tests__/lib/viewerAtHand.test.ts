/** Who a page is drawn for before the database has answered (lib/viewerAtHand, W-007). */
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

import { cookies, headers } from 'next/headers';

import { AUTH_COOKIE as AUTH, ME, STRANGER, cookieOf, sessionOf as session, tokenOf } from '@/__tests__/helpers/heldSession';
import { getShellViewer } from '@/lib/shellViewer';
import { getViewer } from '@/lib/viewer';
import { getViewerAtHand } from '@/lib/viewerAtHand';
import { viewerToText, type RememberedViewer } from '@/lib/viewerMemory';

jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('next/headers', () => ({ cookies: jest.fn(), headers: jest.fn() }));
jest.mock('@/lib/shellViewer', () => ({ getShellViewer: jest.fn() }));
jest.mock('@/lib/viewer', () => ({ ...jest.requireActual('@/lib/viewer'), getViewer: jest.fn() }));

const memory: RememberedViewer = {
    userId: ME, accountLabel: 'Айгуль', reminder: 'telegram', audience: 'women',
    roles: { hasDashboard: true, hasStaff: false, hasAdministrator: false, hasCabinet: true, hasAdmin: false },
};
const truth = { status: 'signed-in', userId: ME, accountLabel: 'Айгуль Асанова', reminder: null, roles: { ...memory.roles, hasDashboard: false } };
const sessionOf = (sub: string) => cookieOf(session(sub));

/** `dest` is what the browser says it loads; `jar` holds its cookies. */
function open(jar: Record<string, string>, { dest = 'document' as string | null, known = true } = {}) {
    jest.mocked(cookies).mockResolvedValue({ get: (name: string) => (name in jar ? { name, value: jar[name] } : undefined) } as never);
    jest.mocked(headers).mockResolvedValue(new Headers(dest ? { 'sec-fetch-dest': dest } : {}) as never);
    jest.mocked(getViewer).mockResolvedValue((known ? { status: 'signed-in', user: { id: ME }, account: {} } : { status: 'anonymous', unsure: true }) as never);
    jest.mocked(getShellViewer).mockResolvedValue(truth as never);
}
const kept = (session: string = sessionOf(ME)) => ({ [AUTH]: session, kezek_viewer: viewerToText(memory) });

test('a page opened anew begins with what the browser remembers of the person of its session, and waits for nothing', async () => {
    open(kept());
    jest.mocked(getViewer).mockReturnValue(new Promise(() => undefined));
    jest.mocked(getShellViewer).mockReturnValue(new Promise(() => undefined));
    await expect(getViewerAtHand()).resolves.toEqual({ viewer: { status: 'signed-in', ...memory }, memory });
});

test('a session that has run out is as good for that: the first visit after a night begins the same way', async () => {
    open(kept(cookieOf(session(ME, { endsIn: -24 * 60 * 60_000 }))));
    await expect(getViewerAtHand()).resolves.toMatchObject({ memory });
    open(kept(JSON.stringify({ access_token: tokenOf(ME) })));
    await expect(getViewerAtHand()).resolves.toMatchObject({ memory });
});

test.each<[string, Record<string, string>]>([
    ['nobody is signed in', { kezek_viewer: viewerToText(memory) }],
    ['another person is signed in', kept(sessionOf(STRANGER))],
    ['the session cannot be read', kept('base64-%%%')],
    ['the token says nothing', kept(JSON.stringify({ access_token: 'x' }))],
    ['nothing is remembered', { [AUTH]: sessionOf(ME) }],
    ['the memory cannot be read', { ...kept(), kezek_viewer: '[1,' }],
])('%s: the page waits for the truth', async (_name, jar) => {
    open(jar);
    await expect(getViewerAtHand()).resolves.toEqual({ viewer: truth, memory: null });
});

// That is also how a page follows «Сохранить», «Кому» or an accepted invitation.
test.each(['empty', 'iframe', null])('what an open tab asks for (%s) is answered with the truth', async (dest) => {
    open(kept(), { dest });
    await expect(getViewerAtHand()).resolves.toEqual({ viewer: truth, memory: null });
});

test('when nobody can tell who this is, the last known header stays: a signed-in person is not shown «Войти»', async () => {
    open(kept(), { dest: 'empty', known: false });
    await expect(getViewerAtHand()).resolves.toMatchObject({ viewer: { accountLabel: 'Айгуль' }, memory });
    open({ [AUTH]: sessionOf(ME) }, { dest: 'empty', known: false });
    await expect(getViewerAtHand()).resolves.toEqual({ viewer: truth, memory: null });
});

/**
 * The memory is a cookie: whoever holds the browser can write anything into it. It may decide what a page looks like for a moment and nothing else.
 * A file that is missing here has to ask getViewer() or getShellViewer(); what a person may see or do is never decided from memory (CONTRIBUTING.md).
 */
test('only what is drawn may come from memory', () => {
    const src = join(__dirname, '../..');
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' })
        .filter((file) => /\.tsx?$/.test(file) && !file.includes('__tests__'))
        .map((file) => join(src, file));
    // resolveViewerAudience(): the side and «signed in» of the catalogue pages, drawn from the same memory.
    const readers = files.filter((file) => /@\/lib\/viewerAtHand'|\bviewerFromText\b|\brecallViewer\b|\bvisitAheadUntil\b|\bresolveViewerAudience\b/.test(readFileSync(file, 'utf8')));
    expect(readers.map((file) => relative(src, file).replaceAll('\\', '/')).sort()).toEqual([
        'app/(home)/page.tsx',
        'app/_components/AppShellHeader.tsx',
        'app/_components/AuthStatusServer.tsx',
        'app/_components/PhoneBarServer.tsx',
        'app/_components/ReminderBanners.tsx',
        'app/_components/ViewerMemory.tsx',
        'app/b/[slug]/page.tsx',
        'app/map/page.tsx',
        'lib/clientAudience.ts',
        'lib/heldSession.ts',
        'lib/homeViewer.ts',
        'lib/viewerAtHand.ts',
        'lib/viewerMemory.ts',
        // Only whether the page may begin before the session is renewed.
        'middleware.ts',
    ]);
});

/** @jest-environment jsdom */
import { act, fireEvent, render, screen, within } from '@testing-library/react';

import { NOW, WORLD, boardOf, listOf, mockRequests, jsonAnswer, openAddress, router } from '@/__tests__/helpers/homePage';
import Home from '@/app/(home)/page';
import { ru } from '@/app/_components/i18n/dictionaries';
import { resolveViewerAudience } from '@/lib/clientAudience';
import { loadHomeBoard, loadHomeFacts, loadHomeKinds } from '@/lib/homeCatalog';

// «Для кого» on the home page (docs/AUDIENCE_SPLIT.md; direction §5.1): nobody is asked first, «Кому: всем» is the last of the filters.
jest.mock('next/navigation', () => jest.requireActual('@/__tests__/helpers/homePage').navigation);
jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru: dictionary } = jest.requireActual('@/app/_components/i18n/dictionaries/ru');
    const value = { locale: 'ru', t: (key: string, fallback?: string) => dictionary[key] ?? fallback ?? key };
    return { useLanguage: () => value };
});
jest.mock('@/app/_components/i18n/server', () => ({ getServerLocale: jest.fn(), getT: jest.fn() }));
jest.mock('@/lib/analyticsTrackEvent', () => ({ HomeViewTracker: () => null }));
jest.mock('@/lib/clientAudience', () => ({ resolveViewerAudience: jest.fn() }));
jest.mock('@/lib/homeCatalog', () => ({ loadHomeBoard: jest.fn(), loadHomeFacts: jest.fn(), loadHomeKinds: jest.fn() }));
jest.mock('@/lib/homeViewer', () => ({ loadHomeViewer: () => ({ visit: Promise.resolve(null), expected: Promise.resolve(null), favorites: Promise.resolve([]) }) }));
jest.mock('@/lib/viewerAtHand', () => ({ getViewerAtHand: async () => ({ viewer: { status: 'anonymous' } }) }));

type Viewer = { audience: 'women' | 'men' | null; signedIn: boolean };

beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({ now: NOW, doNotFake: ['queueMicrotask', 'nextTick', 'setImmediate'] });
    document.cookie = 'kezek_audience=; path=/; max-age=0';
    mockRequests({ '/api/profile/audience': () => jsonAnswer(200, { ok: true }) });
});
afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
});

async function openHome(viewer: Partial<Viewer>, address = '/', list = WORLD.list) {
    (resolveViewerAudience as jest.Mock).mockResolvedValue({ audience: null, signedIn: false, ...viewer });
    (loadHomeBoard as jest.Mock).mockImplementation(() => boardOf({ ...WORLD, list }));
    (loadHomeKinds as jest.Mock).mockResolvedValue(WORLD.kinds);
    (loadHomeFacts as jest.Mock).mockResolvedValue(WORLD.facts);
    const page = await Home({ searchParams: Promise.resolve(openAddress(address)) });
    let view!: ReturnType<typeof render>;
    await act(async () => { view = render(page); });
    return view;
}

const chip = () => screen.getByTestId('audience-chip');
async function choose(side: 'women' | 'men' | 'all') {
    fireEvent.click(chip());
    const sheet = screen.getByRole('dialog', { name: ru['audience.prompt.title'] });
    await act(async () => { fireEvent.click(within(sheet).getByRole('radio', { name: ru[`audience.option.${side}`] })); });
}

it('the first visit is not a question: everybody is shown, and the choice is kept in the browser', async () => {
    await openHome({});
    expect(loadHomeBoard).toHaveBeenCalledWith(expect.objectContaining({ audience: null }), expect.anything());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(chip().textContent).toBe(ru['home.who.all']);

    await choose('men');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(chip().textContent).toBe(ru['home.who.men']);
    expect(document.cookie).toContain('kezek_audience=men');
    expect(router.refresh).toHaveBeenCalledTimes(1);
    // A guest has no profile to save to: the server only writes the same cookie once more, for an iPhone (B-118).
    expect(jest.mocked(global.fetch).mock.calls.map(([url]) => url)).toEqual(['/api/keep-cookies']);
});

it('a known side narrows the list; «Всем» is saved in the profile too', async () => {
    await openHome({ audience: 'men', signedIn: true });
    expect(loadHomeBoard).toHaveBeenCalledWith(expect.objectContaining({ audience: 'men' }), expect.anything());

    await choose('all');
    expect(global.fetch).toHaveBeenCalledWith('/api/profile/audience', expect.objectContaining({ method: 'POST', body: JSON.stringify({ audience: 'all' }) }));
    expect(document.cookie).toContain('kezek_audience=all');
    expect(chip().textContent).toBe(ru['home.who.all']);
});

it('a choice that was not saved is taken back and said', async () => {
    document.cookie = 'kezek_audience=men; path=/';
    mockRequests({ '/api/profile/audience': () => jsonAnswer(500, { ok: false }) });
    await openHome({ audience: 'men', signedIn: true });
    await choose('women');
    expect(document.cookie).toContain('kezek_audience=men');
    expect(chip().textContent).toBe(ru['home.who.men']);
    expect(screen.getByRole('alert').textContent).toBe(ru['audience.saveError']);
    expect(router.refresh).not.toHaveBeenCalled();
});

// B-098: the profile wins over what this browser remembers, «Всем» among its choices.
it.each<[string, Partial<Viewer>, string, string]>([
    ['«Всем» of the profile', { signedIn: true }, 'men', 'all'],
    ['a side of the profile', { audience: 'women', signedIn: true }, 'men', 'women'],
    ['nothing chosen anywhere', { signedIn: true }, '', ''],
    ['a guest, whose page has its side from the cookie itself', {}, 'men', 'men'],
])('this browser afterwards: %s', async (_who, viewer, before, after) => {
    if (before) document.cookie = `kezek_audience=${before}; path=/`;
    await openHome(viewer);
    expect(document.cookie).toBe(after ? `kezek_audience=${after}` : '');
});

it('an empty side is named, and «Показать все» leaves it', async () => {
    await openHome({ audience: 'men' }, '/', listOf());
    const message = screen.getByTestId('home-nobody');
    expect(message.textContent).toContain(ru['audience.empty.men']);
    expect(message.textContent).not.toContain('Сейчас выбрано');
    await act(async () => { fireEvent.click(within(message).getByRole('button', { name: ru['home.none.showAll'] })); });
    expect(document.cookie).toContain('kezek_audience=all');
    expect(router.push).toHaveBeenLastCalledWith('/', { scroll: false });
});

it('the side that hides a kind of service is named with it: its button may stand behind the edge', async () => {
    await openHome({ audience: 'women' }, '/?cat=barbershop', listOf());
    expect(screen.getByTestId('home-nobody').textContent).toContain('Сейчас выбрано: Барбершоп, женщинам.');
});

// Decision of 27 December 2026: the front of the home page is violet for everybody.
it('the page is not tinted by the side', async () => {
    const { container } = await openHome({ audience: 'women' });
    expect(container.querySelector('[data-audience-tint]')).toBeNull();
});

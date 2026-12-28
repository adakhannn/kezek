/** @jest-environment jsdom */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { startTransition, use, useState } from 'react';

import { ru } from '@/app/_components/i18n/dictionaries';
import { OpeningLine } from '@/components/OpeningLine';
import IntentLink from '@/components/ui/IntentLink';
import { isOpening, navigationStarted, REPEAT_AFTER_MS } from '@/lib/openingPage';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: () => ({ locale: 'ru', t: (key: keyof typeof ru) => ru[key] ?? key }),
}));
// The router's part: a press asks `onNavigate` first and goes only if nobody stopped it.
const went = jest.fn();
jest.mock('next/link', () => ({
    __esModule: true,
    default: ({ href, children, onNavigate, prefetch: _prefetch, ...rest }: {
        href: string; children: React.ReactNode; prefetch?: boolean | null; onNavigate?: (event: { preventDefault: () => void }) => void;
    }) => (
        <a
            href={href}
            {...rest}
            onClick={(event) => {
                event.preventDefault();
                let stopped = false;
                onNavigate?.({ preventDefault: () => { stopped = true; } });
                if (!stopped) went(href);
            }}
        >{children}</a>
    ),
}));

/** What the router does: the old page stays until the answer of the server is read. */
let open: (address: string, page: Promise<string>, kind?: 'push' | 'replace' | 'traverse') => void;
function Router() {
    const [page, setPage] = useState<string | Promise<string>>('Записи');
    open = (address, next, kind = 'push') => startTransition(() => {
        navigationStarted(address, kind);
        setPage(next);
    });
    return <main>{typeof page === 'string' ? page : use(page)}</main>;
}

function answer() {
    let send: (text: string) => void = () => undefined;
    const page = new Promise<string>((resolve) => { send = resolve; });
    return { page, send: (text: string) => act(async () => { send(text); await page; }) };
}

const line = () => screen.queryByRole('progressbar', { name: ru['common.loading'] });
const start = (...args: Parameters<typeof open>) => act(async () => { open(...args); });

beforeEach(() => {
    went.mockClear();
    window.history.replaceState(null, '', '/dashboard/bookings');
    render(<><OpeningLine /><Router /></>);
});
afterEach(() => jest.restoreAllMocks());

test('the line stands from the press until the page is on the screen, over the page that is still there', async () => {
    const settings = answer();
    expect(line()).toBeNull();

    await start('/dashboard/settings', settings.page);
    expect(line()).not.toBeNull();
    expect(screen.getByRole('main').textContent).toBe('Записи');

    await settings.send('Настройки');
    expect(screen.getByRole('main').textContent).toBe('Настройки');
    expect(line()).toBeNull();
    expect(isOpening('/dashboard/settings')).toBe(false);
});

test('a page that rewrites its own query shows no line, another page and «Back» do', async () => {
    await start('/dashboard/bookings?status=paid', answer().page, 'replace');
    expect(line()).toBeNull();
    await start('/dashboard', answer().page, 'replace');
    expect(line()).not.toBeNull();
});

test('while a page is opening its link starts nothing more; another link does', async () => {
    render(<><IntentLink href="/dashboard/settings">Настройки</IntentLink><IntentLink href="/dashboard/staff">Сотрудники</IntentLink></>);
    const press = (name: string) => fireEvent.click(screen.getByRole('link', { name }));

    press('Настройки');
    expect(went.mock.calls).toEqual([['/dashboard/settings']]);
    const settings = answer();
    await start('/dashboard/settings', settings.page);

    press('Настройки');
    press('Настройки');
    expect(went).toHaveBeenCalledTimes(1);
    press('Сотрудники');
    expect(went).toHaveBeenLastCalledWith('/dashboard/staff');

    await settings.send('Настройки страница');
    press('Настройки');
    expect(went).toHaveBeenCalledTimes(3);
});

test('a request lost on the way does not lock the link: after a while one more press asks again', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    await start('/dashboard/settings', answer().page);
    now.mockReturnValue(1_000_000 + REPEAT_AFTER_MS - 1);
    expect(isOpening('/dashboard/settings')).toBe(true);
    now.mockReturnValue(1_000_000 + REPEAT_AFTER_MS);
    expect(isOpening('/dashboard/settings')).toBe(false);
});

test('without the line on the page nothing is held back', async () => {
    await start('/dashboard/settings', answer().page);
    expect(isOpening('/dashboard/settings')).toBe(true);
    cleanup();
    expect(isOpening('/dashboard/settings')).toBe(false);
    navigationStarted('/dashboard/settings', 'push');
    expect(isOpening('/dashboard/settings')).toBe(false);
});

/** @jest-environment jsdom */
/** The page of the shared laptop, the owner's block and a person's own PIN (docs/RECEPTION_DESK.md). */
jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('next/navigation', () => ({ useRouter: () => mockRouter }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('@/app/_components/i18n/LanguageSwitcher', () => ({ LanguageSwitcher: () => null }));
jest.mock('@/lib/supabaseClient', () => ({ supabase: { auth: { getSession: jest.fn(async () => ({ data: { session: mockSession }, error: mockAuthError })), signOut: jest.fn(),
    onAuthStateChange: jest.fn((run: typeof mockAuthChange) => { mockAuthChange = run; return { data: { subscription: { unsubscribe: jest.fn() } } }; }),
} } }));

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { en, ky, ru } from '@/app/_components/i18n/dictionaries';
import { receptionEn } from '@/app/_components/i18n/dictionaries/reception.en';
import { receptionKy } from '@/app/_components/i18n/dictionaries/reception.ky';
import { receptionRu } from '@/app/_components/i18n/dictionaries/reception.ru';
import { serverReceptionEn } from '@/app/_components/i18n/dictionaries/serverReception.en';
import { serverReceptionKy } from '@/app/_components/i18n/dictionaries/serverReception.ky';
import { serverReceptionRu } from '@/app/_components/i18n/dictionaries/serverReception.ru';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { DeskPinSection } from '@/app/cabinet/profile/DeskPinSection';
import { ReceptionSection } from '@/app/dashboard/staff/ReceptionSection';
import { ReceptionClient } from '@/app/reception/ReceptionClient';
import { openDesk } from '@/app/reception/deskApi';
import type { DeskOverview } from '@/lib/reception/ownerHttp';

const mockRouter = { push: jest.fn(), refresh: jest.fn() };
let mockSession: object | null = null;
let mockAuthError: object | null = null;
let mockAuthChange: (event: string, session: object | null) => void = () => undefined;
const t = (key: string, fallback?: string) => (ru as Record<string, string>)[key] ?? fallback ?? key;
const reply = (body: object, status = 200) => {
    const response = { ok: status < 400, status, json: async () => body, clone: () => response };
    return Promise.resolve(response);
};
const ok = (data: unknown) => reply({ ok: true, data });
const PERSON = { user_id: 'u1', name: 'Айгуль', pin: 'ready' };
const session = { status: 'ready', device_name: 'Ноутбук', business_name: 'Салон', branch_name: 'Центр', time_zone: 'Asia/Bishkek', today: '2026-12-17', queue: false, people: [PERSON, { user_id: 'u2', name: 'Бермет', pin: 'none' }] };
const visit = { id: 'b1', status: 'confirmed', start_at: '2026-12-17T05:00:00Z', end_at: '2026-12-17T06:00:00Z', staff_id: 's1', staff_name: 'Айгуль', client_name: 'Нурия', client_phone_masked: '•••• 34 56', services: [], client_note: null, walk_in: false };
let answers: Record<string, () => unknown>;
const fetchMock = jest.fn();
const sent = (path: string) => fetchMock.mock.calls.filter(([url]) => String(url).startsWith(`/api/reception${path}`));
/** The state of an answer starts timers of its own, so a few short rounds follow. */
const flush = async (ms = 0) => { for (const step of [ms, 1, 1, 1]) await act(async () => { await jest.advanceTimersByTimeAsync(step); }); };
const press = async (key: string) => { fireEvent.keyDown(window, { key }); await flush(); };

beforeEach(() => {
    jest.useFakeTimers({ now: Date.parse('2026-12-17T04:00:00Z') });
    jest.clearAllMocks();
    fetchMock.mockReset();
    mockSession = null;
    mockAuthError = null;
    window.localStorage.clear();
    answers = {
        '/session': () => ok(session),
        '/day': () => ok({ day: '2026-12-17', closed: null, staff: [{ name: 'Айгуль', hours: [{ start: '09:00', end: '18:00' }], breaks: [], busy: [{ start_at: visit.start_at, end_at: visit.end_at }], waiting: 0 }] }),
        '/unlock': () => ok({ unlock: 'screen-1', name: 'Айгуль', missed: 0 }), '/bookings': () => ok({ day: '2026-12-17', bookings: [visit] }),
        '/options': () => ok({ services: [], staff: [] }), '/lock': () => ok({ locked: true }), '/activity': () => ok({ open: true }),
    };
    fetchMock.mockImplementation((url: string) => {
        const path = Object.keys(answers).filter((item) => url.startsWith(`/api/reception${item}`)).sort((a, b) => b.length - a.length)[0];
        return path ? answers[path]() : reply({ ok: false }, 500);
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    jest.mocked(useLanguage).mockReturnValue({ locale: 'ru', t } as ReturnType<typeof useLanguage>);
});
afterEach(() => { jest.useRealTimers(); });

async function opened() {
    render(<ReceptionClient />);
    await flush(10);
    fireEvent.click(screen.getByRole('button', { name: t('reception.openDay') }));
    fireEvent.click(screen.getByRole('button', { name: 'Айгуль' }));
    for (const digit of '7294') await press(digit);
    await flush(10);
    expect(screen.getByTestId('reception-open').textContent).toContain('Нурия');
}

describe('the laptop', () => {
    it('asks to sign out first when somebody\'s account is open in the browser, and asks the desk nothing', async () => {
        mockSession = { user: {} };
        render(<ReceptionClient />);
        await flush(10);
        expect(screen.getByTestId('reception-signed-in').textContent).toContain(t('reception.signedIn'));
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('an answer that failed is not «nobody is signed in»', async () => {
        mockAuthError = { message: 'offline' };
        render(<ReceptionClient />);
        await flush(10);
        expect(screen.getByTestId('reception-auth-unknown')).toBeTruthy();
        expect(fetchMock).not.toHaveBeenCalled();
        mockAuthError = null;
        fireEvent.click(screen.getByRole('button', { name: t('reception.retry') }));
        await flush(10);
        expect(screen.getByRole('button', { name: t('reception.openDay') })).toBeTruthy();
    });

    it.each(['the library says so', 'the page is looked at again', 'it cannot be read any more'])('an account that appears later closes the open desk: %s', async (how) => {
        await opened();
        if (how === 'it cannot be read any more') mockAuthError = { message: 'offline' }; else mockSession = { user: {} };
        if (how === 'the library says so') act(() => mockAuthChange('SIGNED_IN', mockSession)); else fireEvent.focus(window);
        await flush(10);
        expect(document.body.textContent).not.toContain('Нурия');
        expect(screen.queryByTestId('reception-signed-in') ?? screen.queryByTestId('reception-auth-unknown')).toBeTruthy();
        expect(sent('/lock')).toHaveLength(1);
    });

    it('an empty event of the library is read again and not believed', async () => {
        mockSession = { user: {} };
        render(<ReceptionClient />);
        act(() => mockAuthChange('INITIAL_SESSION', null));
        await flush(10);
        expect(screen.getByTestId('reception-signed-in')).toBeTruthy();
    });

    it('tells the person how many wrong PINs there were while they were away', async () => {
        answers['/unlock'] = () => ok({ unlock: 'screen-1', name: 'Айгуль', missed: 3 });
        await opened();
        expect(screen.getByTestId('reception-missed').textContent).toContain('Неверных PIN с прошлого входа: 3');
    });

    it('who has a PIN of an older secret is sent to set a new one', async () => {
        answers['/session'] = () => ok({ ...session, people: [{ ...PERSON, pin: 'renew' }] });
        render(<ReceptionClient />);
        await flush(10);
        fireEvent.click(screen.getByRole('button', { name: t('reception.openDay') }));
        expect(screen.getByRole<HTMLButtonElement>('button', { name: `Айгуль · ${t('reception.pinState.renew')}` }).disabled).toBe(true);
        expect(screen.getByText(t('reception.pin.where'))).toBeTruthy();
    });

    it('the closed screen shows the hours and says when the branch is closed', async () => {
        answers['/day'] = () => ok({ day: '2026-12-17', closed: { from: '2026-12-17', to: '2026-12-18', note: 'Ремонт' }, staff: [] });
        render(<ReceptionClient />);
        await flush(10);
        expect(screen.getByTestId('reception-branch-closed').textContent).toContain('Ремонт');
        expect(screen.queryByText(t('reception.nobodyWorks'))).toBeNull();
    });

    it('opens with four digits sent once; who has no PIN cannot be chosen', async () => {
        await opened();
        expect(sent('/unlock')).toHaveLength(1);
        expect(JSON.parse(sent('/unlock')[0][1].body)).toEqual({ user_id: 'u1', pin: '7294' });
        expect(sent('/bookings')[0][1].headers['x-desk-unlock']).toBe('screen-1');
        expect(JSON.stringify({ ...window.localStorage, ...window.sessionStorage })).not.toContain('screen-1');
    });

    it('the opened booking shows what the client asked for', async () => {
        answers['/bookings/b1'] = () => ok({
            ...visit, client_note: 'Длинные волосы', branch_id: 'b1', branch_name: 'Центр', business_name: 'Салон', time_zone: 'Asia/Bishkek', duration_min: 60,
            can_confirm: false, can_attend: false, can_no_show: false, in_shift: false, history: { created_at: visit.start_at, events: [], request: null, actions: {} },
        });
        await opened();
        expect(document.body.textContent).not.toContain('Длинные волосы');
        fireEvent.click(screen.getByText(/Нурия/));
        await flush(10);
        expect(screen.getByTestId('reception-booking-card').textContent).toContain('Пожелание клиентаДлинные волосы');
    });

    it('a wrong PIN says how many are left and clears the digits', async () => {
        answers['/unlock'] = () => reply({ ok: false, error: 'desk_pin_wrong', message: 'Неверный PIN. Осталось попыток: 4', details: { left: 4 } }, 403);
        render(<ReceptionClient />);
        await flush(10);
        fireEvent.click(screen.getByRole('button', { name: t('reception.openDay') }));
        expect(screen.getByRole<HTMLButtonElement>('button', { name: `Бермет · ${t('reception.pinState.none')}` }).disabled).toBe(true);
        fireEvent.click(screen.getByRole('button', { name: 'Айгуль' }));
        for (const digit of '8350') await press(digit);
        await flush(10);
        expect(screen.getByText('Неверный PIN. Осталось попыток: 4')).toBeTruthy();
        expect(screen.getByRole('status', { name: 'Введено цифр: 0 из 4' })).toBeTruthy();
    });

    it('closes by itself before the server does, and leaves nothing of the client on the screen', async () => {
        await opened();
        await flush(150_000);
        expect(screen.getByText(/Экран закроется через/)).toBeTruthy();
        await flush(26_000);
        expect(screen.getByTestId('reception-locked').textContent).toContain(t('reception.lockedByTime'));
        expect(document.body.textContent).not.toContain('Нурия');
        expect(sent('/lock')).toHaveLength(1);
        expect(sent('/lock')[0][1]).toMatchObject({ keepalive: true, headers: { 'x-desk-unlock': 'screen-1' } });
    });

    it('a touch keeps it open and is told to the server, not more often than every 20 seconds', async () => {
        await opened();
        for (let second = 0; second < 240; second += 5) { fireEvent.pointerDown(window); await flush(5_000); }
        expect(screen.getByTestId('reception-open')).toBeTruthy();
        const told = sent('/activity').length;
        expect(told).toBeGreaterThanOrEqual(8);
        expect(told).toBeLessThanOrEqual(12);
    });

    it('F9 closes it at once, also without a connection', async () => {
        await opened();
        answers['/lock'] = () => Promise.reject(new Error('offline'));
        fireEvent.keyDown(window, { key: 'F9' });
        expect(document.body.textContent).not.toContain('Нурия');
        await flush(10);
        expect(screen.getByTestId('reception-locked')).toBeTruthy();
    });

    it('a refusal of the server closes the screen; without a connection the old list is marked as old', async () => {
        await opened();
        answers['/bookings'] = () => Promise.reject(new Error('offline'));
        await flush(21_000);
        expect(screen.getByText(/Нет связи, данные на/)).toBeTruthy();
        expect(screen.getByTestId('reception-open').textContent).toContain('Нурия');
        answers['/bookings'] = () => reply({ ok: false, error: 'desk_locked', message: 'x' }, 423);
        await flush(21_000);
        expect(screen.getByTestId('reception-locked')).toBeTruthy();
        expect(document.body.textContent).not.toContain('Нурия');
    });

    it('a late refusal of a screen already closed does not close the next one', async () => {
        const gone = jest.fn();
        const { request, lock } = openDesk('screen-1', gone);
        lock();
        answers['/bookings'] = () => reply({ ok: false, error: 'desk_locked' }, 423);
        await request('/api/reception/bookings');
        expect(gone).not.toHaveBeenCalled();
    });

    it.each(['owner', 'expired', 'key_copied'])('a disconnected one says why (%s) and offers to connect again', async (reason) => {
        answers['/session'] = () => ok({ status: 'disconnected', reason });
        render(<ReceptionClient />);
        await flush(10);
        expect(screen.getByText(t(`reception.gone.${reason}`))).toBeTruthy();
        expect(screen.getByRole('button', { name: t('reception.connect.start') })).toBeTruthy();
    });
});

describe('the accounts', () => {
    const calls = () => fetchMock.mock.calls.map(([url, init]) => [url, init?.method, init?.body ? JSON.parse(init.body) : null]);
    const view: DeskOverview = {
        enabled: true, branches: [{ id: 'b1', name: 'Центр', people: [
            { user_id: 'u1', name: 'Эля', automatic: true, pin: 'ready', last_open_at: null }, { user_id: 'u2', name: 'Айгуль', automatic: false, pin: 'none', last_open_at: null },
        ] }],
        devices: [{ id: 'd1', name: 'Ноутбук', branch_id: 'b1', connected_at: '2026-12-17T04:00:00Z', last_seen_at: '2026-12-17T04:00:00Z', expires_at: '2026-12-31T04:00:00Z', blocked: true, copied_at: null }],
        team: [{ user_id: 'u3', name: 'Бермет', branch_id: 'b1', owner: false }, { user_id: 'u4', name: 'Нурия', branch_id: 'b1', owner: false }, { user_id: 'own', name: 'Хозяйка', branch_id: null, owner: true }],
        without_account: 2, log: [],
    };
    beforeEach(() => { jest.useRealTimers(); fetchMock.mockImplementation((url: string) => ok(url.endsWith('preview') ? { created_at: '2026-12-17T04:00:00Z', expires_at: '2026-12-17T04:10:00Z' } : { changed: true })); });

    it('the owner sees the code checked before the laptop is connected to a named branch', async () => {
        render(<ReceptionSection view={view} timeZone="Asia/Bishkek" />);
        fireEvent.click(screen.getByRole('button', { name: t('receptionOwner.connect') }));
        fireEvent.change(screen.getByLabelText(t('receptionOwner.code')), { target: { value: 'nn4p ye9a' } });
        fireEvent.change(screen.getByLabelText(t('receptionOwner.deviceName')), { target: { value: 'У входа' } });
        fireEvent.click(screen.getByRole('button', { name: t('receptionOwner.check') }));
        expect(await screen.findByText(/Подключить его к филиалу «Центр»\?/)).toBeTruthy();
        expect(calls()).toEqual([['/api/dashboard/reception/pairing/preview', 'POST', { code: 'nn4p ye9a' }]]);
        fireEvent.click(screen.getByRole('button', { name: t('receptionOwner.approve') }));
        await screen.findByText(t('receptionOwner.connected'));
        expect(calls()[1]).toEqual(['/api/dashboard/reception/pairing/approve', 'POST', { code: 'nn4p ye9a', branch_id: 'b1', name: 'У входа' }]);
    });

    it('adds all masters of the branch, resets a PIN and removes only whom the owner added', async () => {
        render(<ReceptionSection view={view} timeZone="Asia/Bishkek" />);
        fireEvent.click(screen.getByRole('button', { name: t('receptionOwner.addAll') }));
        await waitFor(() => expect(calls()).toEqual([['/api/dashboard/reception/people', 'PUT', { branch_id: 'b1', user_ids: ['u3', 'u4'], on: true }]]));
        // «Эля» is an administrator of the branch; «Айгуль» has no PIN to reset.
        expect([screen.getAllByRole('button', { name: t('receptionOwner.remove') }).length, screen.getAllByRole('button', { name: t('receptionOwner.reset') }).length]).toEqual([1, 1]);
        await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: t('receptionOwner.reset') }).disabled).toBe(false));
        fireEvent.click(screen.getByRole('button', { name: t('receptionOwner.reset') }));
        fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: t('receptionOwner.reset') }));
        await waitFor(() => expect(calls()[1]).toEqual(['/api/dashboard/reception/pins/u1', 'DELETE', null]));
    });

    it('a person types the PIN twice; it is not in a password field and is cleared after the answer', async () => {
        const { container, rerender } = render(<DeskPinSection places={[{ biz_id: 'z', business_name: 'Салон', branches: ['Центр'], pin: 'none' }]} />);
        const [first, again] = [screen.getByLabelText<HTMLInputElement>(t('deskPin.new')), screen.getByLabelText<HTMLInputElement>(t('deskPin.again'))];
        fireEvent.change(first, { target: { value: '72a94' } });
        fireEvent.change(again, { target: { value: '7295' } });
        fireEvent.click(screen.getByRole('button', { name: t('deskPin.create') }));
        expect(screen.getByText(t('deskPin.different'))).toBeTruthy();
        expect(fetchMock).not.toHaveBeenCalled();
        fireEvent.change(again, { target: { value: '7294' } });
        fireEvent.click(screen.getByRole('button', { name: t('deskPin.create') }));
        await screen.findByText(t('deskPin.saved'));
        expect(calls()).toEqual([['/api/me/desk-pin', 'PUT', { biz_id: 'z', pin: '7294' }]]);
        expect([first.value, again.value, container.querySelectorAll('input[type=password]').length]).toEqual(['', '', 0]);
        rerender(<DeskPinSection places={[]} />);
        expect(container.textContent).toBe('');
    });
});

it('every text is in three languages with the same slots', () => {
    const slots = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
    for (const [base, ...others] of [[receptionRu, receptionKy, receptionEn], [serverReceptionRu, serverReceptionKy, serverReceptionEn]] as Array<Array<Record<string, string>>>) {
        for (const other of others) {
            expect(Object.keys(other)).toEqual(Object.keys(base));
            for (const key of Object.keys(base)) expect([key, slots(other[key])]).toEqual([key, slots(base[key])]);
        }
    }
    for (const dictionary of [ru, ky, en]) expect((dictionary as Record<string, string>)['reception.title']).toBeTruthy();
});

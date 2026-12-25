/** @jest-environment jsdom */
/** The shared tablet (docs/RECEPTION_DESK.md): the QR, the screen of a client and the work screen that a phone opens on it. */
jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }) }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn(), adoptLocale: jest.fn() }));
jest.mock('@/app/_components/i18n/LanguageSwitcher', () => ({ LanguageSwitcher: () => null }));
jest.mock('@/lib/supabaseClient', () => ({ supabase: { auth: { getSession: jest.fn(async () => ({ data: { session: mockSession }, error: mockAuthError })), signOut: jest.fn(),
    onAuthStateChange: jest.fn((run: typeof mockAuthChange) => { mockAuthChange = run; return { data: { subscription: { unsubscribe: jest.fn() } } }; }),
} } }));

import { act, fireEvent, render, screen, within } from '@testing-library/react';

import { en, ky, ru } from '@/app/_components/i18n/dictionaries';
import { receptionEn } from '@/app/_components/i18n/dictionaries/reception.en';
import { receptionKy } from '@/app/_components/i18n/dictionaries/reception.ky';
import { receptionRu } from '@/app/_components/i18n/dictionaries/reception.ru';
import { serverReceptionEn } from '@/app/_components/i18n/dictionaries/serverReception.en';
import { serverReceptionKy } from '@/app/_components/i18n/dictionaries/serverReception.ky';
import { serverReceptionRu } from '@/app/_components/i18n/dictionaries/serverReception.ru';
import { adoptLocale, useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { ReceptionClient } from '@/app/reception/ReceptionClient';
import { openScreen } from '@/app/reception/deskApi';
import type { DoorOpening } from '@/lib/reception/doorTypes';

let mockSession: object | null = null;
let mockAuthError: object | null = null;
let mockAuthChange: (event: string, session: object | null) => void = () => undefined;
const t = (key: string, fallback?: string) => (ru as Record<string, string>)[key] ?? fallback ?? key;
type Init = { method?: string; headers?: Record<string, string>; body?: string; keepalive?: boolean };
const reply = (body: object, status = 200) => {
    const response = { ok: status < 400, status, json: async () => body, clone: () => response };
    return Promise.resolve(response);
};
const ok = (data: unknown) => reply({ ok: true, data });
const refuse = (error: string, status: number, message = 'x') => reply({ ok: false, error, message }, status);
const lost = () => Promise.reject(new TypeError('Failed to fetch'));

const session = { status: 'ready', device_name: 'Планшет у входа', business_name: 'Салон', branch_name: 'Центр', time_zone: 'Asia/Bishkek', today: '2026-12-17', queue: true, build: 'v1' };
const visit = { id: 'b1', status: 'confirmed', start_at: '2026-12-17T05:00:00Z', end_at: '2026-12-17T06:00:00Z', staff_id: 's1', staff_name: 'Эльмира', client_name: 'Нурия', client_phone_masked: '•••• 34 56', services: [], client_note: null, walk_in: false };
const service = (id: string, name: string, price: number | null = 500) => ({ id, name_ru: name, name_ky: null, name_en: null, duration_min: 30, price_from: price, price_to: price });
const choice = {
    name: 'Айгуль', last_service_ids: [], services: [service('cut', 'Стрижка'), service('color', 'Окрашивание'), service('nails', 'Маникюр')],
    masters: [{ id: 'aziz', name: 'Азиз', service_ids: ['cut', 'color'] }, { id: 'elmira', name: 'Эльмира', service_ids: ['cut', 'nails'] }],
};
const option = (staff_id: string | null, over: object = {}) => ({ staff_id, available: true, reason: null, eta_start: '2026-12-17T04:00:00Z', position: 1, waiting_count: 0, booked_ahead: 0, delay_min: 0, ...over });
const place = { staff_name: 'Азиз', status: 'waiting', eta_start: '2026-12-17T08:20:00Z', people_ahead: 1, booked_ahead: 0, told_by: null };
const CLIENT: DoorOpening = { as: 'client', id: 'visit-1', name: 'Айгуль', locale: 'ky' };
const WORK: DoorOpening = { as: 'work', id: 'screen-1', name: 'Эльмира', locale: 'ru' };

let answers: Record<string, (url: string, init: Init) => unknown>;
/** What a phone has opened on the tablet, as the server knows it. */
let opened: DoorOpening | null;
let codes: number;
const fetchMock = jest.fn();
const path = (url: string) => Object.keys(answers).filter((item) => url.startsWith(`/api/reception${item}`)).sort((a, b) => b.length - a.length)[0];
const sent = (name: string): Array<[string, Init]> => fetchMock.mock.calls.filter(([url]) => path(String(url)) === name) as never;
/** The state of an answer starts timers of its own, so a few short rounds follow. */
const flush = async (ms = 0) => { for (const step of [ms, 1, 1, 1]) await act(async () => { await jest.advanceTimersByTimeAsync(step); }); };
const button = (key: string) => screen.getByRole<HTMLButtonElement>('button', { name: t(key) });

beforeEach(() => {
    jest.useFakeTimers({ now: Date.parse('2026-12-17T04:00:00Z') });
    jest.clearAllMocks();
    // jsdom has no crypto.randomUUID; browsers do.
    let numbers = 0;
    Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: () => `00000000-0000-4000-8000-00000000000${++numbers}` });
    fetchMock.mockReset();
    mockSession = null;
    mockAuthError = null;
    opened = null;
    codes = 0;
    window.localStorage.clear();
    window.sessionStorage.clear();
    answers = {
        '/session': () => ok(session),
        '/door': (_url, init) => {
            const { code, showing } = JSON.parse(init.body!) as { code: boolean; showing: string | null };
            if (code) codes += 1;
            return ok({
                moved: false, opened: opened && opened.id !== showing ? opened : null, over: showing !== null && opened?.id !== showing, renew: false, seen: null,
                code: code ? { code: `ACDEFGHJK${codes + 2}`, number: 46 + codes } : null,
            });
        },
        '/day': () => ok({ day: '2026-12-17', closed: null, staff: [
            { name: 'Эльмира', hours: [{ start: '09:00', end: '18:00' }], breaks: [], busy: [{ start_at: visit.start_at, end_at: visit.end_at }], waiting: 0 },
            { name: 'Азиз', hours: [{ start: '09:00', end: '18:00' }], breaks: [], busy: [{ start_at: '2026-12-17T03:30:00Z', end_at: '2026-12-17T08:20:00Z' }], waiting: 2 },
        ] }),
        '/visit': () => ok(choice), '/visit/preview': () => ok({ ...option('elmira'), options: [option('aziz', { eta_start: '2026-12-17T08:20:00Z', waiting_count: 1 }), option('elmira')] }),
        '/visit/join': () => { opened = null; return ok(place); }, '/visit/close': () => { opened = null; return ok({ closed: true }); },
        '/bookings': () => ok({ day: '2026-12-17', bookings: [visit] }), '/options': () => ok({ services: [], staff: [] }), '/activity': () => ok({ open: true }),
        '/lock': () => { opened = null; return ok({ locked: true }); },
    };
    fetchMock.mockImplementation((url: string, init: Init) => path(url) ? answers[path(url)](url, init) : reply({ ok: false }, 500));
    global.fetch = fetchMock as unknown as typeof fetch;
    jest.mocked(useLanguage).mockReturnValue({ locale: 'ru', t } as ReturnType<typeof useLanguage>);
});
afterEach(() => { jest.useRealTimers(); });

async function free() {
    render(<ReceptionClient build="v1" />);
    await flush(10);
    expect(screen.getByTestId('reception-door')).toBeTruthy();
}
/** Somebody has pressed the button on their phone: the tablet hears it with its next question. */
async function comes(who: DoorOpening) {
    opened = who;
    await flush(6_100);
    expect(screen.getByTestId(who.as === 'work' ? 'reception-open' : 'reception-client')).toBeTruthy();
}
async function atMasters() {
    await free();
    await comes(CLIENT);
    fireEvent.click(screen.getByRole('checkbox', { name: /Стрижка/ }));
    fireEvent.click(button('reception.visit.next'));
    await flush(10);
}
const rows = () => screen.getAllByTestId('reception-master-option').map((row) => row.textContent);

describe('the tablet itself', () => {
    it('asks to sign out first when somebody\'s account is open in the browser, and asks the desk nothing', async () => {
        mockSession = { user: {} };
        render(<ReceptionClient build="v1" />);
        await flush(10);
        expect(screen.getByTestId('reception-signed-in').textContent).toContain(t('reception.signedIn'));
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('an answer that failed is not «nobody is signed in»', async () => {
        mockAuthError = { message: 'offline' };
        render(<ReceptionClient build="v1" />);
        await flush(10);
        expect(screen.getByTestId('reception-auth-unknown')).toBeTruthy();
        expect(fetchMock).not.toHaveBeenCalled();
        mockAuthError = null;
        fireEvent.click(button('reception.retry'));
        await flush(10);
        expect(screen.getByTestId('reception-door')).toBeTruthy();
    });

    it.each([['the library says so', WORK], ['the page is looked at again', WORK], ['it cannot be read any more', WORK], ['the library says so', CLIENT]] as const)(
        'an account that appears later closes what is open: %s', async (how, who) => {
            await free();
            await comes(who);
            if (how === 'it cannot be read any more') mockAuthError = { message: 'offline' }; else mockSession = { user: {} };
            if (how === 'the library says so') act(() => mockAuthChange('SIGNED_IN', mockSession)); else fireEvent.focus(window);
            await flush(10);
            expect(document.body.textContent).not.toMatch(/Нурия|Айгуль/);
            expect(screen.queryByTestId('reception-signed-in') ?? screen.queryByTestId('reception-auth-unknown')).toBeTruthy();
            expect(sent(who.as === 'work' ? '/lock' : '/visit/close')).toHaveLength(1);
        });

    it('an empty event of the library is read again and not believed', async () => {
        mockSession = { user: {} };
        render(<ReceptionClient build="v1" />);
        act(() => mockAuthChange('INITIAL_SESSION', null));
        await flush(10);
        expect(screen.getByTestId('reception-signed-in')).toBeTruthy();
    });

    it.each(['owner', 'expired', 'key_copied'])('a disconnected one says why (%s) and offers to connect again', async (reason) => {
        answers['/session'] = () => ok({ status: 'disconnected', reason });
        render(<ReceptionClient build="v1" />);
        await flush(10);
        expect(screen.getByText(t(`reception.gone.${reason}`))).toBeTruthy();
        expect(button('reception.connect.start')).toBeTruthy();
        expect(sent('/door')).toHaveLength(0);
    });

    it('a door that is refused asks the session at once what has happened', async () => {
        await free();
        const before = sent('/session').length;
        answers['/door'] = () => refuse('desk_disconnected', 401);
        answers['/session'] = () => ok({ status: 'disconnected', reason: 'owner' });
        await flush(21_000);
        expect(sent('/session').length).toBeGreaterThan(before);
        expect(screen.getByText(t('reception.gone.owner'))).toBeTruthy();
    });

    it('takes a new version by itself, but not while somebody is at it', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        await free();
        await comes(WORK);
        answers['/session'] = () => ok({ ...session, build: 'v2' });
        const version = () => window.sessionStorage.getItem('kezek_desk_build');
        for (let minute = 0; minute < 6; minute += 1) { fireEvent.pointerDown(window); await flush(60_000); }
        expect(screen.getByTestId('reception-open')).toBeTruthy();
        expect(version()).toBeNull();
        fireEvent.keyDown(window, { key: 'F9' });
        await flush(10);
        expect(version()).toBe('v2');
        jest.mocked(console.error).mockRestore();
    });
});

describe('the QR', () => {
    it('is the link for a phone, with a number for the team that is not in it', async () => {
        await free();
        expect(screen.getByRole('heading', { name: 'Встать в очередь' })).toBeTruthy();
        expect(screen.getByTestId('reception-qr').dataset.code).toBe('ACDEFGHJK3');
        expect(within(screen.getByTestId('reception-qr')).getByTitle(t('reception.door.qr'))).toBeTruthy();
        expect(screen.getByTestId('reception-number').textContent).toBe('Сотрудникам: 47');
        expect(JSON.stringify({ ...window.localStorage, ...window.sessionStorage })).toBe('{}');
        expect(sent('/door')[0][1].headers!['x-desk-page']).toMatch(/^[\w-]{43}$/);
    });

    it('shows who works today and who is free now, and nothing about the clients', async () => {
        await free();
        const states = screen.getAllByTestId('reception-master').map((item) => item.textContent);
        expect(states).toEqual(['ЭльмираСейчас свободно, до 11:00', 'АзизЗанято до 14:20Ждут в очереди: 2']);
        expect(document.body.textContent).not.toContain('Нурия');
    });

    it('is the entrance of the team only while the live queue is off', async () => {
        answers['/session'] = () => ok({ ...session, queue: false });
        await free();
        expect(screen.getByRole('heading', { name: 'Вход для сотрудников' })).toBeTruthy();
        expect(screen.getByTestId('reception-queue-off')).toBeTruthy();
        expect(screen.getByTestId('reception-qr')).toBeTruthy();
        expect(screen.queryByText(t('reception.door.step1'))).toBeNull();
    });

    it('says when the branch is closed', async () => {
        answers['/day'] = () => ok({ day: '2026-12-17', closed: { from: '2026-12-17', to: '2026-12-18', note: 'Ремонт' }, staff: [] });
        await free();
        expect(screen.getByTestId('reception-branch-closed').textContent).toContain('Ремонт');
        expect(screen.queryByText(t('reception.nobodyWorks'))).toBeNull();
    });

    it('is not shown without a connection, because it would let nobody in', async () => {
        await free();
        answers['/door'] = lost;
        await flush(30_000);
        expect(screen.queryByTestId('reception-qr')).toBeNull();
        expect(screen.getByTestId('reception-no-qr').textContent).toBe(t('reception.door.offline'));
    });

    it('moves to another window, and comes back on a press', async () => {
        await free();
        const usual = answers['/door'];
        answers['/door'] = () => ok({ moved: true });
        await flush(6_100);
        expect(screen.getByTestId('reception-moved')).toBeTruthy();
        answers['/door'] = usual;
        fireEvent.click(button('reception.door.here'));
        await flush(10);
        expect(screen.getByTestId('reception-qr')).toBeTruthy();
    });
});

describe('a client', () => {
    it('chooses a service and a master, and stands in the queue', async () => {
        await atMasters();
        expect(screen.getByRole('heading', { name: 'Айгуль, выберите мастера' })).toBeTruthy();
        expect(rows()).toEqual(['Любой мастерСвободен сейчас', 'АзизПримерно в 14:20', 'ЭльмираСвободен сейчас']);
        fireEvent.click(screen.getByRole('radio', { name: /Азиз/ }));
        fireEvent.click(button('queue.client.join'));
        await flush(10);
        const [, init] = sent('/visit/join')[0];
        expect(JSON.parse(init.body!)).toEqual({ staff_id: 'aziz', service_ids: ['cut'] });
        expect(init.headers).toMatchObject({ 'x-desk-visit': 'visit-1', 'Idempotency-Key': expect.stringMatching(/^[0-9a-f-]{36}$/) });
        expect(init.headers).not.toHaveProperty('x-desk-unlock');
        const said = screen.getByTestId('reception-place').textContent;
        expect(said).toContain('Вы в очереди к мастеру Азиз');
        expect(said).toContain('примерно в 14:20');
        // The next one reads the same screen: nothing on it says who it was.
        expect(document.body.textContent).not.toContain('Айгуль');
        await flush(15_000);
        expect(screen.getByTestId('reception-qr')).toBeTruthy();
        expect(JSON.stringify({ ...window.localStorage, ...window.sessionStorage })).not.toContain('visit-1');
    });

    it('«Любой мастер» is chosen until a name is touched', async () => {
        await atMasters();
        fireEvent.click(button('queue.client.join'));
        await flush(10);
        expect(JSON.parse(sent('/visit/join')[0][1].body!)).toEqual({ staff_id: null, service_ids: ['cut'] });
    });

    it('a service that no master does together with the chosen ones cannot be added', async () => {
        await free();
        await comes(CLIENT);
        expect(button('reception.visit.next').disabled).toBe(true);
        fireEvent.click(screen.getByRole('checkbox', { name: /Окрашивание/ }));
        expect(screen.getByRole<HTMLButtonElement>('checkbox', { name: /Маникюр/ }).disabled).toBe(true);
        expect(screen.getByRole<HTMLButtonElement>('checkbox', { name: /Стрижка/ }).disabled).toBe(false);
        expect(button('reception.visit.next').disabled).toBe(false);
    });

    it('what they had the last time is chosen already, and can be changed', async () => {
        answers['/visit'] = () => ok({ ...choice, last_service_ids: ['nails'] });
        await free();
        await comes(CLIENT);
        await flush(10);
        expect(screen.getByTestId('reception-masters').textContent).toContain('Маникюр');
        expect(sent('/visit/preview')[0][0]).toContain('service_id=nails');
        fireEvent.click(screen.getByTestId('reception-change'));
        expect(screen.getByRole('checkbox', { name: /Маникюр/ }).getAttribute('aria-checked')).toBe('true');
    });

    it('is asked whether they are still here, and a minute after the last touch the screen is closed', async () => {
        await atMasters();
        await flush(46_000);
        expect(screen.getByRole('dialog').textContent).toContain(t('reception.visit.still'));
        fireEvent.pointerDown(window);
        await flush(10);
        expect(screen.queryByRole('dialog')).toBeNull();
        await flush(61_000);
        expect(screen.getByTestId('reception-closed').textContent).toContain(t('reception.closed.client'));
        expect(document.body.textContent).not.toContain('Айгуль');
        expect(sent('/visit/close')).toHaveLength(1);
        expect(sent('/visit/close')[0][1]).toMatchObject({ keepalive: true, headers: { 'x-desk-visit': 'visit-1' } });
    });

    it('«Закрыть» closes at once and leaves no word about it; a lost word is said again', async () => {
        await atMasters();
        answers['/visit/close'] = lost;
        fireEvent.click(screen.getByTestId('reception-client-close'));
        expect(screen.getByTestId('reception-door')).toBeTruthy();
        expect(screen.queryByTestId('reception-closed')).toBeNull();
        await flush(5_100);
        expect(sent('/visit/close')).toHaveLength(2);
        // The server has not heard it yet, and the person is not shown again.
        expect(screen.getByTestId('reception-door')).toBeTruthy();
    });

    it('a lost answer is asked for again with the same number, by itself and by the person', async () => {
        await atMasters();
        answers['/visit/join'] = lost;
        fireEvent.click(button('queue.client.join'));
        await flush(10);
        expect(sent('/visit/join')).toHaveLength(3);
        expect(screen.getByText(t('reception.visit.notSent'))).toBeTruthy();
        answers['/visit/join'] = () => ok(place);
        fireEvent.click(button('queue.client.join'));
        await flush(10);
        expect(screen.getByTestId('reception-place')).toBeTruthy();
        expect(new Set(sent('/visit/join').map(([, init]) => init.headers!['Idempotency-Key'])).size).toBe(1);
    });

    it('a refusal is said in the words of the server, and the masters are read again', async () => {
        await atMasters();
        answers['/visit/join'] = () => refuse('walk_in_unavailable', 409, 'Очередь к мастеру уже заполнена');
        const reads = sent('/visit/preview').length;
        fireEvent.click(button('queue.client.join'));
        await flush(10);
        expect(screen.getByText('Очередь к мастеру уже заполнена')).toBeTruthy();
        expect(sent('/visit/preview').length).toBe(reads + 1);
        expect(button('queue.client.join').disabled).toBe(false);
    });

    it('nobody can be chosen: the reason stands above the masters and the button is off', async () => {
        const full = { available: false, reason: 'full', eta_start: null };
        answers['/visit/preview'] = () => ok({ ...option(null, full), options: [option('aziz', full), option('elmira', full)] });
        await atMasters();
        expect(button('queue.client.join').disabled).toBe(true);
        expect(screen.getAllByText(t('queue.client.reason.full')).length).toBeGreaterThan(1);
        expect(screen.getByText(t('reception.visit.otherTime'))).toBeTruthy();
    });

    it('closed by the server, the screen goes and says how to go on', async () => {
        await atMasters();
        opened = null;
        await flush(2_100);
        expect(screen.getByTestId('reception-closed').textContent).toContain(t('reception.closed.client'));
        // The server has closed it: there is nothing to tell.
        expect(sent('/visit/close')).toHaveLength(0);
    });

    it('the next one does not wait for the words to the one before', async () => {
        await atMasters();
        fireEvent.click(button('queue.client.join'));
        await flush(10);
        expect(screen.getByTestId('reception-place')).toBeTruthy();
        await comes({ ...CLIENT, id: 'visit-2', name: 'Бермет' });
        expect(document.body.textContent).toContain('Бермет');
        expect(screen.queryByTestId('reception-place')).toBeNull();
    });

    it('reads the language of their phone, and the tablet gets its own back', async () => {
        await atMasters();
        expect(adoptLocale).toHaveBeenLastCalledWith('ky');
        jest.mocked(useLanguage).mockReturnValue({ locale: 'ky', t } as ReturnType<typeof useLanguage>);
        await flush(1_000);
        fireEvent.click(screen.getByTestId('reception-client-close'));
        await flush(10);
        expect(adoptLocale).toHaveBeenLastCalledWith('ru');
        expect(window.localStorage.getItem('kezek_desk_lang')).toBeNull();
    });
});

describe('the work screen', () => {
    beforeEach(async () => {
        await free();
        await comes(WORK);
        await flush(10);
        expect(screen.getByTestId('reception-open').textContent).toContain('Нурия');
    });

    it('is opened by the phone: every request says which screen it is, and the page keeps the number in memory only', () => {
        expect(screen.getByRole('heading', { name: /Эльмира/ })).toBeTruthy();
        expect(sent('/bookings')[0][1].headers!['x-desk-unlock']).toBe('screen-1');
        expect(sent('/bookings')[0][1].headers).not.toHaveProperty('x-desk-visit');
        expect(JSON.stringify({ ...window.localStorage, ...window.sessionStorage })).not.toContain('screen-1');
    });

    it('the opened booking shows what the client asked for', async () => {
        answers['/bookings/b1'] = () => ok({
            ...visit, client_note: 'Длинные волосы', branch_id: 'b1', branch_name: 'Центр', business_name: 'Салон', time_zone: 'Asia/Bishkek', duration_min: 60,
            can_confirm: false, can_attend: false, can_no_show: false, in_shift: false, history: { created_at: visit.start_at, events: [], request: null, actions: {} },
        });
        expect(document.body.textContent).not.toContain('Длинные волосы');
        fireEvent.click(screen.getByText(/Нурия/));
        await flush(10);
        expect(screen.getByTestId('reception-booking-card').textContent).toContain('Пожелание клиентаДлинные волосы');
    });

    it('closes by itself before the server does, and leaves nothing of the client on the screen', async () => {
        await flush(150_000);
        expect(screen.getByText(/Экран закроется через/)).toBeTruthy();
        await flush(26_000);
        expect(screen.getByTestId('reception-closed').textContent).toContain(t('reception.closed.work'));
        expect(document.body.textContent).not.toContain('Нурия');
        expect(sent('/lock')).toHaveLength(1);
        expect(sent('/lock')[0][1]).toMatchObject({ keepalive: true, headers: { 'x-desk-unlock': 'screen-1' } });
    });

    it('a touch keeps it open and is told to the server, not more often than every 20 seconds', async () => {
        for (let second = 0; second < 240; second += 5) { fireEvent.pointerDown(window); await flush(5_000); }
        expect(screen.getByTestId('reception-open')).toBeTruthy();
        const told = sent('/activity').length;
        expect(told).toBeGreaterThanOrEqual(8);
        expect(told).toBeLessThanOrEqual(12);
    });

    it('F9 closes it at once, also without a connection', async () => {
        answers['/lock'] = lost;
        fireEvent.keyDown(window, { key: 'F9' });
        expect(document.body.textContent).not.toContain('Нурия');
        await flush(10);
        expect(screen.getByTestId('reception-door')).toBeTruthy();
    });

    it('is closed from the phone within a few seconds', async () => {
        opened = null;
        await flush(16_000);
        expect(screen.getByTestId('reception-closed').textContent).toContain(t('reception.closed.work'));
        expect(document.body.textContent).not.toContain('Нурия');
    });

    it('a refusal of the server closes the screen; without a connection the old list is marked as old', async () => {
        answers['/bookings'] = lost;
        await flush(21_000);
        expect(screen.getByText(/Нет связи, данные на/)).toBeTruthy();
        expect(screen.getByTestId('reception-open').textContent).toContain('Нурия');
        opened = null;
        answers['/bookings'] = () => refuse('desk_locked', 423);
        await flush(21_000);
        expect(screen.getByTestId('reception-door')).toBeTruthy();
        expect(document.body.textContent).not.toContain('Нурия');
    });
});

it('a late refusal of a screen already closed does not close the next one', async () => {
    const gone = jest.fn();
    const { request, lock } = openScreen('work', 'screen-1', gone);
    lock();
    answers['/bookings'] = () => refuse('desk_locked', 423);
    await request('/api/reception/bookings');
    expect(gone).not.toHaveBeenCalled();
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

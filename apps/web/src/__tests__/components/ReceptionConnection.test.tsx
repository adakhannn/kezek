/** @jest-environment jsdom */
/** The shared laptop without a connection: no request without a limit, old data said aloud, commands of unknown outcome (docs/RECEPTION_DESK.md). */
jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('@/app/_components/i18n/LanguageSwitcher', () => ({ LanguageSwitcher: () => null }));
jest.mock('@/lib/supabaseClient', () => ({ supabase: { auth: {
    getSession: jest.fn(async () => ({ data: { session: null }, error: null })), signOut: jest.fn(),
    onAuthStateChange: jest.fn(() => ({ data: { subscription: { unsubscribe: jest.fn() } } })),
} } }));

import { act, fireEvent, render, screen } from '@testing-library/react';

import { ru } from '@/app/_components/i18n/dictionaries';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { ReceptionClient } from '@/app/reception/ReceptionClient';
import { isUnknown } from '@/app/reception/deskApi';

const t = (key: string, fallback?: string) => (ru as Record<string, string>)[key] ?? fallback ?? key;
const reply = (body: object, status = 200) => {
    const response = { ok: status < 400, status, json: async () => body, clone: () => response };
    return Promise.resolve(response);
};
const ok = (data: unknown) => reply({ ok: true, data });
/** A request that never answers, like one sent just before a laptop fell asleep. */
const hang = () => new Promise(() => undefined);
const PERSON = { user_id: 'u1', name: 'Айгуль', pin: 'ready' };
const session = { status: 'ready', device_name: 'Ноутбук', business_name: 'Салон', branch_name: 'Центр', time_zone: 'Asia/Bishkek', today: '2026-12-17', queue: true, people: [PERSON] };
const visit = { id: 'b1', status: 'confirmed', start_at: '2026-12-17T02:00:00Z', end_at: '2026-12-17T03:00:00Z', staff_id: 's1', staff_name: 'Айгуль', client_name: 'Нурия', client_phone_masked: null, services: [], walk_in: false };
const card = { ...visit, time_zone: 'Asia/Bishkek', can_attend: true, can_no_show: true, in_shift: false, history: { created_at: '2026-12-16T04:00:00Z', created_by: null, events: [], actions: null } };
const worker = (hours: Array<{ start: string; end: string }>) => ({ name: 'Айгуль', hours, breaks: [], busy: [], waiting: 0 });
const lockedDay = (day: string, staff = [worker([{ start: '09:00', end: '18:00' }])]) => ok({ day, closed: null, staff });
const board = { queue_day: '2026-12-17', settings: { mode: 'staff', max_waiting: 5, max_wait_min: 120, call_timeout_min: 5, join_radius_m: 500, requires_shift: false },
    staff: [{ staff_id: 's1', name: 'Азамат', working_today: true, shift: 'open', entries: [{
        id: 'e1', status: 'waiting', booking_id: 'b9', staff_id: 's1', start_at: '2026-12-17T05:00:00Z', end_at: '2026-12-17T05:30:00Z', eta_start: null, position: 1,
        joined_at: '2026-12-17T03:55:00Z', called_at: null, serving_at: null, services: [], origin: 'reception', client_id: null, client_name: 'Бакыт', client_phone_masked: null,
    }] }] };
let answers: Record<string, (url: string) => unknown>;
const fetchMock = jest.fn();
const sent = (path: string) => fetchMock.mock.calls.filter(([url]) => String(url).startsWith(`/api/reception${path}`));
const flush = async (ms = 0) => { for (const step of [ms, 1, 1, 1]) await act(async () => { await jest.advanceTimersByTimeAsync(step); }); };
const connection = () => screen.queryByTestId('reception-connection')?.textContent ?? '';
/** The laptop slept: the clock went on, the timers did not. */
const sleep = (ms: number) => jest.setSystemTime(Date.now() + ms);
const wake = async () => { fireEvent(window, new Event('focus')); await flush(); };

beforeEach(() => {
    jest.useFakeTimers({ now: Date.parse('2026-12-17T04:00:00Z') });
    jest.clearAllMocks();
    fetchMock.mockReset();
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true });
    answers = {
        '/session': () => ok(session), '/day': (url) => lockedDay(new URL(url, 'http://x').searchParams.get('day') ?? ''),
        '/unlock': () => ok({ unlock: 'screen-1', name: 'Айгуль', missed: 0 }), '/bookings': () => ok({ day: '2026-12-17', bookings: [visit] }), '/bookings/b1': () => ok(card),
        '/options': () => ok({ services: [], staff: [] }), '/lock': () => ok({ locked: true }), '/activity': () => ok({ open: true }), '/queue': () => ok(board),
    };
    fetchMock.mockImplementation((url: string) => {
        const path = Object.keys(answers).filter((item) => url.startsWith(`/api/reception${item}`)).sort((a, b) => b.length - a.length)[0];
        return path ? answers[path](url) : reply({ ok: false }, 500);
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    jest.mocked(useLanguage).mockReturnValue({ locale: 'ru', t } as ReturnType<typeof useLanguage>);
});
afterEach(() => { jest.useRealTimers(); });

async function locked() {
    render(<ReceptionClient />);
    await flush(10);
    expect(screen.getByTestId('reception-locked')).toBeTruthy();
}
async function pin(target = 'reception.openDay') {
    fireEvent.click(screen.getByRole('button', { name: t(target) }));
    fireEvent.click(screen.getByRole('button', { name: 'Айгуль' }));
    for (const digit of '7294') { fireEvent.keyDown(window, { key: digit }); await flush(); }
}
async function opened(target = 'reception.openDay') {
    await locked();
    await pin(target);
    await flush(10);
    expect(screen.getByTestId('reception-open')).toBeTruthy();
}

describe('reads', () => {
    it('a read that hangs becomes «Нет связи» with the time of the data, and reads do not pile up', async () => {
        await opened();
        answers['/bookings'] = hang;
        const before = sent('/bookings?').length;
        await flush(20_000);
        expect(connection()).toBe('');
        await flush(10_000);
        expect(connection()).toContain('Нет связи, данные на 10:00');
        expect(screen.getByTestId('reception-open').textContent).toContain('Нурия');
        // A minute more: one read per poll, each given up before the next one starts.
        const aborted = fetchMock.mock.calls.slice(-1)[0][1].signal as AbortSignal;
        await flush(60_000);
        expect(aborted.aborted).toBe(true);
        expect(sent('/bookings?').length - before).toBeLessThanOrEqual(5);
    });

    it('right after a sleep old data says so at once, before any answer, on the open and on the locked screen', async () => {
        await opened();
        answers['/bookings'] = hang;
        sleep(40 * 60_000);
        await wake();
        expect(connection()).toContain('Связи пока нет, данные на 10:00');
        fireEvent.keyDown(window, { key: 'F9' });
        await flush();
        answers['/day'] = hang;
        answers['/session'] = hang;
        await flush(5_000);
        sleep(40 * 60_000);
        await wake();
        expect(screen.getByTestId('reception-locked').textContent).toMatch(/Связи пока нет, данные на \d\d:\d\d/);
    });

    it('a burst of wake-ups asks once, not once per event', async () => {
        await opened();
        answers['/bookings'] = hang;
        sleep(5 * 60_000);
        const before = sent('/bookings?').length;
        for (const name of ['focus', 'pageshow', 'online', 'focus', 'online']) fireEvent(window, new Event(name));
        await flush();
        expect(sent('/bookings?').length - before).toBe(1);
    });

    it('a read replaced by a newer one says nothing about the connection', async () => {
        await opened();
        answers['/bookings'] = hang;
        await flush(20_000);
        answers['/bookings'] = () => new Promise((resolve) => { setTimeout(() => resolve(ok({ day: '2026-12-17', bookings: [visit] })), 3_000); });
        sleep(2_000);
        await wake();
        await flush(500);
        expect(connection()).toBe('');
        await flush(3_000);
        expect(connection()).toBe('');
    });

    it('an older answer never takes the place of a newer one', async () => {
        await opened();
        let late: (value: unknown) => void = () => undefined;
        answers['/bookings'] = () => new Promise((resolve) => { late = resolve; });
        await flush(20_000);
        answers['/bookings'] = () => ok({ day: '2026-12-17', bookings: [{ ...visit, client_name: 'Новая' }] });
        sleep(2_000);
        await wake();
        expect(screen.getByTestId('reception-open').textContent).toContain('Новая');
        await act(async () => { late(await ok({ day: '2026-12-17', bookings: [visit] })); });
        await flush();
        expect(screen.getByTestId('reception-open').textContent).toContain('Новая');
        expect(screen.getByTestId('reception-open').textContent).not.toContain('Нурия');
    });

    it('a failed check of the laptop is seen on the locked screen and goes away by itself when the network is back', async () => {
        await locked();
        answers['/session'] = () => Promise.reject(new TypeError('Failed to fetch'));
        sleep(61_000);
        await wake();
        expect(screen.getByTestId('reception-session-failed').textContent).toContain(t('reception.sessionFailed'));
        answers['/session'] = () => ok(session);
        fireEvent(window, new Event('online'));
        await flush();
        expect(screen.queryByTestId('reception-session-failed')).toBeNull();
    });

    it('a session that hangs is given up and asked again every 20 seconds', async () => {
        await locked();
        answers['/session'] = hang;
        sleep(61_000);
        await wake();
        await flush(15_000);
        expect(screen.getByTestId('reception-session-failed')).toBeTruthy();
        answers['/session'] = () => ok(session);
        await flush(20_000);
        expect(screen.queryByTestId('reception-session-failed')).toBeNull();
    });
});

describe('commands', () => {
    it('a PIN without an answer may have been counted, and the dialog says so', async () => {
        await locked();
        answers['/unlock'] = hang;
        await pin();
        expect(screen.getByText(t('reception.pin.checking'))).toBeTruthy();
        await flush(15_000);
        expect(screen.getByRole('alert').textContent).toBe(t('reception.pin.unknown'));
        expect(screen.getByRole('status', { name: 'Введено цифр: 0 из 4' })).toBeTruthy();
    });

    it('a PIN typed without any network is not sent and not counted', async () => {
        await locked();
        Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
        await pin();
        expect(screen.getByRole('alert').textContent).toBe(t('reception.pin.offline'));
        expect(sent('/unlock')).toHaveLength(0);
    });

    it('a mark without an answer is not called failed; the card is read again', async () => {
        await opened();
        fireEvent.click(screen.getByTestId('reception-booking'));
        await flush(10);
        answers['/bookings/b1/attendance'] = hang;
        const reads = sent('/bookings/b1').length;
        fireEvent.click(screen.getByRole('button', { name: t('administrator.attended') }));
        await flush(15_000);
        expect(screen.getByRole('alert').textContent).toBe(t('reception.unknown.booking'));
        expect(sent('/bookings/b1').length - sent('/bookings/b1/attendance').length).toBeGreaterThan(reads);
    });

    it('a call of the queue without an answer waits for the board before the buttons come back', async () => {
        await opened('reception.openQueue');
        await flush(10);
        answers['/queue/staff'] = hang;
        fireEvent.click(screen.getByRole('button', { name: 'Позвать следующего' }));
        answers['/queue'] = hang;
        await flush(15_000);
        expect(screen.getByText(t('reception.unknown.queue'))).toBeTruthy();
        expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Позвать следующего' }).disabled).toBe(true);
        answers['/queue'] = () => ok(board);
        await flush(15_000);
        expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Позвать следующего' }).disabled).toBe(false);
    });
});

it('only an answer of the server itself is a refusal; none, or a gateway\'s page, leaves the outcome unknown', () => {
    const refused = (status: number, code: string | null) => ({ ok: false as const, status, code, message: null, details: null });
    expect([refused(0, null), refused(504, null), refused(500, 'internal'), refused(409, 'desk_busy'), refused(403, 'desk_pin_wrong')].map(isUnknown)).toEqual([true, true, false, false, false]);
});

it('an empty locked day offers the next day on which somebody works', async () => {
    answers['/day'] = (url) => {
        const day = new URL(url, 'http://x').searchParams.get('day');
        return day === '2026-12-20' ? lockedDay(day) : lockedDay(day ?? '', []);
    };
    await locked();
    expect(screen.getByText(t('reception.nobodyWorks'))).toBeTruthy();
    fireEvent.click(screen.getByTestId('reception-next-day'));
    await flush(10);
    expect(screen.getAllByTestId('reception-master')).toHaveLength(1);
    expect(sent('/day?day=2026-12-2').length).toBeGreaterThan(0);
});

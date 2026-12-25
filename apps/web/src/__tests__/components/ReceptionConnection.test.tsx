/** @jest-environment jsdom */
/** The shared tablet without a connection: no request without a limit, old data said aloud, commands of unknown outcome (docs/RECEPTION_DESK.md). */
jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn(), adoptLocale: jest.fn() }));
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
/** A request that never answers, like one sent just before a tablet fell asleep. */
const hang = () => new Promise(() => undefined);
const session = { status: 'ready', device_name: 'Планшет', business_name: 'Салон', branch_name: 'Центр', time_zone: 'Asia/Bishkek', today: '2026-12-17', queue: true };
const visit = { id: 'b1', status: 'confirmed', start_at: '2026-12-17T02:00:00Z', end_at: '2026-12-17T03:00:00Z', staff_id: 's1', staff_name: 'Айгуль', client_name: 'Нурия', client_phone_masked: null, services: [], walk_in: false };
const card = { ...visit, time_zone: 'Asia/Bishkek', can_attend: true, can_no_show: true, in_shift: false, history: { created_at: '2026-12-16T04:00:00Z', created_by: null, events: [], actions: null } };
const worker = (hours: Array<{ start: string; end: string }>) => ({ name: 'Айгуль', hours, breaks: [], busy: [], waiting: 0 });
const today = () => ok({ day: '2026-12-17', closed: null, staff: [worker([{ start: '09:00', end: '18:00' }])] });
/** The screen somebody has opened from their phone, as the server knows it. */
let open: { as: 'work'; id: string; name: string; locale: 'ru' } | null;
const board = { queue_day: '2026-12-17', settings: { mode: 'staff', max_waiting: 5, max_wait_min: 120, call_timeout_min: 5, join_radius_m: 500, requires_shift: false },
    staff: [{ staff_id: 's1', name: 'Азамат', working_today: true, shift: 'open', entries: [{
        id: 'e1', status: 'waiting', booking_id: 'b9', staff_id: 's1', start_at: '2026-12-17T05:00:00Z', end_at: '2026-12-17T05:30:00Z', eta_start: null, position: 1,
        joined_at: '2026-12-17T03:55:00Z', called_at: null, serving_at: null, services: [], origin: 'reception', client_id: null, client_name: 'Бакыт', client_phone_masked: null,
    }] }] };
let answers: Record<string, (url: string, init: { body: string }) => unknown>;
const fetchMock = jest.fn();
const sent = (path: string) => fetchMock.mock.calls.filter(([url]) => String(url).startsWith(`/api/reception${path}`));
const flush = async (ms = 0) => { for (const step of [ms, 1, 1, 1]) await act(async () => { await jest.advanceTimersByTimeAsync(step); }); };
const connection = () => screen.queryByTestId('reception-connection')?.textContent ?? '';
/** The tablet slept: the clock went on, the timers did not. */
const sleep = (ms: number) => jest.setSystemTime(Date.now() + ms);
const wake = async () => { fireEvent(window, new Event('focus')); await flush(); };

beforeEach(() => {
    jest.useFakeTimers({ now: Date.parse('2026-12-17T04:00:00Z') });
    jest.clearAllMocks();
    fetchMock.mockReset();
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true });
    answers = {
        '/session': () => ok(session), '/day': today,
        '/door': (_url, init) => {
            const { code, showing } = JSON.parse(init.body) as { code: boolean; showing: string | null };
            return ok({
                moved: false, opened: open && open.id !== showing ? open : null, over: showing !== null && open?.id !== showing, renew: false, seen: null,
                code: code ? { code: 'ACDEFGHJK3', number: 47 } : null,
            });
        },
        '/bookings': () => ok({ day: '2026-12-17', bookings: [visit] }), '/bookings/b1': () => ok(card),
        '/options': () => ok({ services: [], staff: [] }), '/lock': () => { open = null; return ok({ locked: true }); }, '/activity': () => ok({ open: true }), '/queue': () => ok(board),
    };
    open = null;
    fetchMock.mockImplementation((url: string, init: { body: string }) => {
        const path = Object.keys(answers).filter((item) => url.startsWith(`/api/reception${item}`)).sort((a, b) => b.length - a.length)[0];
        return path ? answers[path](url, init) : reply({ ok: false }, 500);
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    jest.mocked(useLanguage).mockReturnValue({ locale: 'ru', t } as ReturnType<typeof useLanguage>);
});
afterEach(() => { jest.useRealTimers(); });

async function free() {
    render(<ReceptionClient build={null} />);
    await flush(10);
    expect(screen.getByTestId('reception-door')).toBeTruthy();
}
/** The work screen, one second old: opened exactly at 10:01 of the salon. */
async function opened() {
    await free();
    open = { as: 'work', id: 'screen-1', name: 'Айгуль', locale: 'ru' };
    sleep(60_000 - (Date.now() % 60_000));
    fireEvent(window, new Event('focus'));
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
        expect(connection()).toContain('Нет связи, данные на 10:01');
        expect(screen.getByTestId('reception-open').textContent).toContain('Нурия');
        // A minute more: one read per poll, each given up before the next one starts.
        const aborted = fetchMock.mock.calls.slice(-1)[0][1].signal as AbortSignal;
        await flush(60_000);
        expect(aborted.aborted).toBe(true);
        expect(sent('/bookings?').length - before).toBeLessThanOrEqual(5);
    });

    it('right after a sleep old data says so at once, before any answer, on the work screen and beside the QR', async () => {
        await opened();
        answers['/bookings'] = hang;
        sleep(40 * 60_000);
        await wake();
        expect(connection()).toContain('Связи пока нет, данные на 10:01');
        fireEvent.keyDown(window, { key: 'F9' });
        await flush();
        answers['/day'] = hang;
        answers['/session'] = hang;
        await flush(5_000);
        expect(screen.getByTestId('reception-today').textContent).not.toContain('Данные на');
        sleep(40 * 60_000);
        await wake();
        await flush(1_000);
        expect(screen.getByTestId('reception-today').textContent).toMatch(/Данные на \d\d:\d\d/);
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

    it('a failed check of the tablet is seen above the QR and goes away by itself when the network is back', async () => {
        await free();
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
        await free();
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
        await opened();
        fireEvent.click(screen.getByRole('button', { name: t('administrator.tab.queue') }));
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
    expect([refused(0, null), refused(504, null), refused(500, 'internal'), refused(409, 'desk_busy'), refused(423, 'desk_visit_over')].map(isUnknown)).toEqual([true, true, false, false, false]);
});

it('a day on which nobody works says so, and the QR stays: the team needs it as well', async () => {
    answers['/day'] = () => ok({ day: '2026-12-17', closed: null, staff: [worker([])] });
    await free();
    expect(screen.getByText(t('reception.nobodyWorks'))).toBeTruthy();
    expect(screen.queryAllByTestId('reception-master')).toHaveLength(0);
    expect(screen.getByTestId('reception-qr')).toBeTruthy();
});

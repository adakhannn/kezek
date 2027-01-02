/**
 * The live queue screens (docs/WALK_IN_QUEUE.md §11): the master's block on the workspace and the reception's
 * «Очередь» in «Записи». Hidden while the queue is off; commands go to
 * the right route; the board is polled only while the screen is in front.
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { apiRequest } from '../../../lib/api';
import { supabase } from '../../../lib/supabase';
import BookingsWorkspace from '../../../screens/manage/bookings/BookingsWorkspace';
import StaffQueueBlock from '../../../screens/queue/StaffQueueBlock';
import { createTestQueryClient } from '../../testQueryClient';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));

let mockFocused = true;
jest.mock('../../../hooks/useScreenFocused', () => ({ useScreenFocused: () => mockFocused }));

jest.mock('../../../screens/manage/bookings/BookingsCalendarTab', () => {
    const { createElement } = jest.requireActual<typeof import('react')>('react');
    const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
    return { __esModule: true, default: () => createElement(Text, { testID: 'calendar-stub' }, 'BookingsCalendarTab') };
});
jest.mock('../../../screens/manage/bookings/BookingsListTab', () => {
    const { createElement } = jest.requireActual<typeof import('react')>('react');
    const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
    return { __esModule: true, default: () => createElement(Text, { testID: 'list-stub' }, 'BookingsListTab') };
});

const mockToast = jest.fn();
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockToast }) }));

jest.mock('../../../screens/manage/currentBusiness', () => ({ ensureCurrentBusiness: jest.fn(async () => undefined) }));

const api = jest.mocked(apiRequest);
const ENTRY_WAITING = '11111111-1111-4111-8111-111111111111';
const ENTRY_CALLED = '22222222-2222-4222-8222-222222222222';
const STAFF = 'staff-1';
// CI runs in band on Linux, slower: the heavy screens get time to settle.
const WAIT = { timeout: 5000 };

const staffInfo = {
    id: STAFF, full_name: 'Азамат', biz_id: 'biz', created_at: null,
    branch: { id: 'branch-1', name: 'Центр' }, business: { id: 'biz', name: 'Low Fade', tz: 'Asia/Bishkek' },
};

const ticket = (id: string, status: string, extra: Record<string, unknown> = {}) => ({
    id, status, booking_id: `booking-${id}`, staff_id: STAFF, branch_id: 'branch-1',
    start_at: '2026-12-04T08:40:00Z', end_at: '2026-12-04T09:10:00Z', eta_start: '2026-12-04T08:40:00Z',
    joined_at: new Date(Date.now() - 12 * 60_000).toISOString(), called_at: null,
    services: [{ id: 'svc-1', name_ru: 'Стрижка', duration_min: 30 }],
    client_name: null, client_phone: null, ...extra,
});

const board = (mode: string, entries: unknown[] = [], member: Record<string, unknown> = {}, settings: Record<string, unknown> = {}) => ({
    ok: true,
    data: {
        queue_day: '2026-12-04',
        settings: { mode, max_waiting: 5, max_wait_min: 120, call_timeout_min: 5, join_radius_m: 500, requires_shift: true, shifts: true, ...settings },
        staff: [{ staff_id: STAFF, name: 'Азамат', working_today: true, shift: 'open', accepts: true, delay_min: null, day_end: null, bookings: [], recent: [], entries, ...member }],
    },
});
const minutes = (value: number) => new Date(Date.now() + value * 60_000).toISOString();
/** A booking by time that is going on now. */
const byTime = (extra: Record<string, unknown> = {}) => ({ id: 'by-time', start_at: minutes(-5), end_at: minutes(25), status: 'confirmed', client_name: 'Айгуль', ...extra });

const command = (status: string, changed = true) => ({ ok: true, data: { entry: ticket(ENTRY_WAITING, status), changed, moved: false, conflict: null } });

function renderWith(node: React.ReactElement) {
    return render(<QueryClientProvider client={createTestQueryClient()}>{node}</QueryClientProvider>);
}

const getCalls = (path: string) => api.mock.calls.filter(([endpoint, init]) => endpoint === path && !(init as RequestInit | undefined)?.method);

beforeEach(() => {
    api.mockReset();
    mockToast.mockReset();
    mockFocused = true;
    (supabase.auth.getSession as jest.Mock).mockResolvedValue({ data: { session: { user: { id: 'user-1' } } } });
});

afterEach(() => {
    jest.useRealTimers();
});

describe('the master\'s queue block', () => {
    test('only «Принять клиента» while the queue is off; nothing when the first read fails', async () => {
        api.mockResolvedValueOnce(board('off'));
        const off = renderWith(<StaffQueueBlock staffInfo={staffInfo} services={[]} />);
        expect(await screen.findByTestId('staff-take-client', undefined, WAIT)).toBeTruthy();
        expect(api).toHaveBeenCalledWith('/api/staff/queue', { headers: { 'x-kezek-staff-id': STAFF } });
        expect(screen.queryByTestId('staff-queue-add')).toBeNull();
        expect(screen.queryByTestId(`queue-staff-${STAFF}`)).toBeNull();
        off.unmount();

        api.mockRejectedValueOnce(new Error('HTTP 404'));
        renderWith(<StaffQueueBlock staffInfo={staffInfo} services={[]} />);
        await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
        expect(screen.queryByTestId('staff-queue')).toBeNull();
    });

    test('turned off with tickets left: the line stays to be served, nobody new is added', async () => {
        api.mockResolvedValue(board('off', [ticket(ENTRY_WAITING, 'waiting', { client_name: 'Бакыт' })]) as never);
        renderWith(<StaffQueueBlock staffInfo={staffInfo} services={[]} />);
        expect(await screen.findByText('Бакыт', undefined, WAIT)).toBeTruthy();
        expect(screen.queryByTestId('staff-queue-add')).toBeNull();
    });

    test('shows the line and calls the ticket through the master route; no «Убрать»', async () => {
        api.mockImplementation(async (path: string) => (path === '/api/staff/queue'
            ? board('staff', [ticket(ENTRY_WAITING, 'waiting', { client_name: 'Бакыт' })])
            : command('called')) as never);
        renderWith(<StaffQueueBlock staffInfo={staffInfo} services={[]} />);
        expect(await screen.findByTestId('staff-queue', undefined, WAIT)).toBeTruthy();
        expect(screen.getByText('Бакыт')).toBeTruthy();
        expect(screen.getByText('Стрижка')).toBeTruthy();
        expect(screen.getByText('Ждёт 1 человек')).toBeTruthy();
        expect(screen.getByText('На смене')).toBeTruthy();
        expect(screen.queryByTestId(`queue-remove-${ENTRY_WAITING}`)).toBeNull();

        fireEvent.press(screen.getByTestId(`queue-call-${ENTRY_WAITING}`));
        await waitFor(() => expect(api).toHaveBeenCalledWith(`/api/staff/queue/${ENTRY_WAITING}/call`, { method: 'POST', headers: { 'x-kezek-staff-id': STAFF } }));
        // The board is read again right after the command.
        await waitFor(() => expect(getCalls('/api/staff/queue').length).toBeGreaterThanOrEqual(2));
    });

    test('a master who takes only bookings has no block, except to serve whoever already waits', async () => {
        api.mockResolvedValueOnce(board('clients', [], { accepts: false }));
        const booked = renderWith(<StaffQueueBlock staffInfo={staffInfo} services={[]} />);
        await waitFor(() => expect(api).toHaveBeenCalledTimes(1));
        expect(screen.queryByTestId('staff-queue')).toBeNull();
        booked.unmount();

        api.mockResolvedValue(board('clients', [ticket(ENTRY_WAITING, 'waiting', { client_name: 'Бакыт' })], { accepts: false }) as never);
        renderWith(<StaffQueueBlock staffInfo={staffInfo} services={[]} />);
        expect(await screen.findByText('Бакыт', undefined, WAIT)).toBeTruthy();
        expect(screen.queryByTestId('staff-queue-add')).toBeNull();
    });

    test('«Готово, следующий»: one press ends the visit and calls the one named under the button', async () => {
        api.mockImplementation(async (path: string) => (path === '/api/staff/queue'
            ? board('staff', [ticket(ENTRY_CALLED, 'serving', { client_name: 'Нурбек' }), ticket(ENTRY_WAITING, 'waiting', { client_name: 'Бакыт' })])
            : command('called')) as never);
        const serving = renderWith(<StaffQueueBlock staffInfo={staffInfo} services={[]} />);
        expect(await screen.findByText('Готово, следующий', undefined, WAIT)).toBeTruthy();
        expect(screen.getByText('Следующий: Бакыт')).toBeTruthy();
        fireEvent.press(screen.getByTestId(`queue-call-next-${STAFF}`));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/staff/queue/call-next', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-kezek-staff-id': STAFF },
            body: JSON.stringify({ entry_id: ENTRY_WAITING, finish_id: ENTRY_CALLED }),
        }));
        serving.unmount();

        // Somebody is already on the way: nobody else is called over them.
        api.mockResolvedValue(board('staff', [ticket(ENTRY_CALLED, 'called'), ticket(ENTRY_WAITING, 'waiting', { client_name: 'Бакыт' })]) as never);
        renderWith(<StaffQueueBlock staffInfo={staffInfo} services={[]} />);
        expect(await screen.findByText('Бакыт', undefined, WAIT)).toBeTruthy();
        expect(screen.queryByTestId(`queue-call-next-${STAFF}`)).toBeNull();
    });

    test('«Готово, следующий» says what it did, not what was asked for', async () => {
        const lines = [ticket(ENTRY_CALLED, 'serving', { client_name: 'Нурбек' }), ticket(ENTRY_WAITING, 'waiting', { client_name: 'Бакыт' })];
        for (const [answer, ...said] of [
            [command('called'), 'Визит завершён, следующего позвали', 'success'],
            [command('done'), 'Визит завершён. Следующего уже нет в очереди, никого не позвали', 'info'],
            [command('called', false), 'Очередь уже изменилась, экран обновлён', 'info'],
        ] as const) {
            api.mockImplementation(async (path: string) => (path === '/api/staff/queue' ? board('staff', lines) : answer) as never);
            const view = renderWith(<StaffQueueBlock staffInfo={staffInfo} services={[]} />);
            fireEvent.press(await screen.findByTestId(`queue-call-next-${STAFF}`, undefined, WAIT));
            await waitFor(() => expect(mockToast).toHaveBeenLastCalledWith(...said), WAIT);
            view.unmount();
        }
    });

    test('a late master, a client who may not fit today and their booking later the same day are said', async () => {
        api.mockResolvedValue(board('staff', [ticket(ENTRY_WAITING, 'waiting', {
            client_name: 'Бакыт', fits_today: false, later_booking: { id: 'later', start_at: '2026-12-04T11:00:00Z', staff_name: 'Айбек' },
        })], { delay_min: 15 }) as never);
        renderWith(<StaffQueueBlock staffInfo={staffInfo} services={[]} />);
        expect(await screen.findByText('Ждёт 1 человек · Задержка 15 мин', undefined, WAIT)).toBeTruthy();
        expect(screen.getByText('Сегодня может не успеть')).toBeTruthy();
        expect(screen.getByText('Есть запись на 17:00, мастер Айбек')).toBeTruthy();
    });

    test('a booking by time that is going on: the master says «Пришёл» only while «Финансы» are off, never «Не пришёл»', async () => {
        api.mockResolvedValue(board('staff', [], { bookings: [byTime()] }) as never);
        const financeOn = renderWith(<StaffQueueBlock staffInfo={staffInfo} services={[]} />);
        expect(await screen.findByText(/^Сейчас по записи: Айгуль, /, undefined, WAIT)).toBeTruthy();
        expect(screen.queryByTestId('queue-came-by-time')).toBeNull();
        financeOn.unmount();

        renderWith(<StaffQueueBlock staffInfo={staffInfo} services={[]} financeOff />);
        fireEvent.press(await screen.findByTestId('queue-came-by-time', undefined, WAIT));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/bookings/by-time/mark-own-visit', { method: 'POST', headers: { 'X-Kezek-Biz-Id': 'biz' } }));
        expect(screen.queryByTestId('queue-absent-by-time')).toBeNull();
    });

    test('whoever did not come can be put back within the hour', async () => {
        const skipped = (id: string, name: string, until: string, here: string | null = null) => ticket(id, 'skipped', { client_name: name, return_until: until, here_at: here });
        const other = '99999999-9999-4999-8999-999999999999';
        api.mockImplementation(async (path: string) => (path === '/api/staff/queue'
            ? board('staff', [], { recent: [skipped(ENTRY_CALLED, 'Нурбек', minutes(20), '2026-12-04T08:20:00Z'), skipped(ENTRY_WAITING, 'Поздно', minutes(-1)), skipped(other, 'Айгуль', minutes(30))] })
            : command('waiting')) as never);
        renderWith(<StaffQueueBlock staffInfo={staffInfo} services={[]} />);
        expect(await screen.findByText('Не подошли', undefined, WAIT)).toBeTruthy();
        expect(screen.queryByText('Поздно')).toBeNull();
        // The client answered «Я у мастера»: the row says it, and only that row.
        expect(screen.getByTestId(`queue-here-${ENTRY_CALLED}`).props.children).toBe('В 14:20 клиент сообщил, что он у мастера');
        expect(screen.queryByTestId(`queue-here-${other}`)).toBeNull();
        fireEvent.press(screen.getByTestId(`queue-return-${ENTRY_CALLED}`));
        await waitFor(() => expect(api).toHaveBeenCalledWith(`/api/staff/queue/${ENTRY_CALLED}/return`, { method: 'POST', headers: { 'x-kezek-staff-id': STAFF } }));
    });

    test('without «Финансы» nobody asks about a shift', async () => {
        api.mockResolvedValue(board('staff', [ticket(ENTRY_WAITING, 'waiting', { client_name: 'Бакыт' })], { shift: null }, { shifts: false }) as never);
        renderWith(<StaffQueueBlock staffInfo={staffInfo} services={[]} financeOff />);
        expect(await screen.findByText('Бакыт', undefined, WAIT)).toBeTruthy();
        expect(screen.queryByTestId(`queue-shift-${STAFF}`)).toBeNull();
    });

    test('after call_timeout_min the master sees «Не подошёл?»', async () => {
        api.mockResolvedValue(board('staff', [
            ticket(ENTRY_CALLED, 'called', { client_name: 'Бакыт', called_at: new Date(Date.now() - 6 * 60_000).toISOString() }),
        ]) as never);
        renderWith(<StaffQueueBlock staffInfo={staffInfo} services={[]} />);
        expect(await screen.findByText('Не подошёл?', undefined, WAIT)).toBeTruthy();
        expect(screen.getByTestId(`queue-noshow-next-${ENTRY_CALLED}`)).toBeTruthy();
        fireEvent.press(screen.getByTestId(`queue-wait-more-${ENTRY_CALLED}`));
        expect(screen.queryByText('Не подошёл?')).toBeNull();
    });

    test('a called client whom no message reaches: call them aloud, or by phone when there is a number', async () => {
        const called = { called_at: new Date(Date.now() - 60_000).toISOString() };
        const line = `queue-call-aloud-${ENTRY_CALLED}`;
        for (const [extra, text] of [
            [{ gets_messages: false, client_name: 'Бакыт', client_phone: '+996555112233' }, 'Сообщение клиенту не придёт: позовите голосом или позвоните.'],
            [{ gets_messages: false }, 'Сообщение клиенту не придёт: позовите голосом.'],
            [{ gets_messages: true }, null],
            [{}, null],
        ] as const) {
            api.mockResolvedValue(board('staff', [ticket(ENTRY_CALLED, 'called', { ...called, ...extra })]) as never);
            const view = renderWith(<StaffQueueBlock staffInfo={staffInfo} services={[]} />);
            expect(await screen.findByTestId(`queue-entry-${ENTRY_CALLED}`, undefined, WAIT)).toBeTruthy();
            if (text) expect(screen.getByTestId(line).props.children).toBe(text);
            else expect(screen.queryByTestId(line)).toBeNull();
            view.unmount();
        }
    });

    test('polls every 15 s while the workspace is in front, not while it is covered', async () => {
        jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
        api.mockResolvedValue(board('staff') as never);
        const focused = renderWith(<StaffQueueBlock staffInfo={staffInfo} services={[]} />);
        await waitFor(() => expect(getCalls('/api/staff/queue')).toHaveLength(1));
        await act(async () => { await jest.advanceTimersByTimeAsync(15_000); });
        await waitFor(() => expect(getCalls('/api/staff/queue')).toHaveLength(2));
        focused.unmount();

        api.mockClear();
        mockFocused = false;
        renderWith(<StaffQueueBlock staffInfo={staffInfo} services={[]} />);
        await waitFor(() => expect(getCalls('/api/staff/queue')).toHaveLength(1));
        await act(async () => { await jest.advanceTimersByTimeAsync(45_000); });
        expect(getCalls('/api/staff/queue')).toHaveLength(1);
    });

    test('adds a walk-in client with the master\'s own service', async () => {
        api.mockImplementation(async (path: string, init?: RequestInit) => {
            if (path === '/api/staff/queue' && init?.method === 'POST') return { ok: true, data: { entry: ticket(ENTRY_WAITING, 'waiting'), replayed: false } } as never;
            return board('staff') as never;
        });
        renderWith(<StaffQueueBlock staffInfo={staffInfo} services={[{ id: 'svc-1', name_ru: 'Стрижка', duration_min: 30, price_from: null, price_to: null }]} />);
        fireEvent.press(await screen.findByTestId('staff-queue-add', undefined, WAIT));
        fireEvent.press(await screen.findByText('Стрижка · 30 мин', undefined, WAIT));
        fireEvent.press(screen.getByTestId('queue-add-submit'));
        await waitFor(() => {
            const post = api.mock.calls.find(([path, init]) => path === '/api/staff/queue' && (init as RequestInit)?.method === 'POST');
            expect(post).toBeTruthy();
            expect(JSON.parse((post![1] as RequestInit).body as string)).toEqual({ service_ids: ['svc-1'] });
        });
    });
});

test('the refusal stands next to the button that was pressed, not at the top of a form that is scrolled away', async () => {
    const refusal = 'Ждать пришлось бы до 19:15, это дольше, чем разрешено в настройках очереди. Запишите клиента на время.';
    api.mockImplementation(async (path: string, init?: RequestInit) => {
        if (path === '/api/staff/queue' && init?.method === 'POST') throw new Error(refusal);
        return board('staff') as never;
    });
    renderWith(<StaffQueueBlock staffInfo={staffInfo} services={[{ id: 'svc-1', name_ru: 'Стрижка', duration_min: 30, price_from: null, price_to: null }]} />);
    fireEvent.press(await screen.findByTestId('staff-queue-add', undefined, WAIT));
    fireEvent.press(await screen.findByText('Стрижка · 30 мин', undefined, WAIT));
    fireEvent.press(screen.getByTestId('queue-add-submit'));
    expect(await screen.findByText(refusal, undefined, WAIT)).toBeTruthy();
    expect(within(screen.getByTestId('queue-add-sheet')).queryByText(refusal)).toBeNull();
});

test('«Принять клиента»: the master reads who waits, begins all the same, and the QR of the visit is on the screen', async () => {
    const serving = ticket(ENTRY_CALLED, 'serving', { client_id: null });
    let begun = false;
    api.mockImplementation(async (path: string, init?: RequestInit) => {
        if (path.endsWith('/visit-link')) return { ok: true, data: { url: 'https://kelchi.kg/v/key' } } as never;
        if (path.endsWith('/take')) {
            if (!JSON.parse(String(init?.body)).confirmed) return { ok: true, data: { entry: null, asks: { minutes: 30, waiting: { entry_id: ENTRY_WAITING, client_name: 'Бакыт' } } } } as never;
            begun = true;
            return { ok: true, data: { entry: serving, changed: true, moved: false, conflict: null } } as never;
        }
        return board('off', begun ? [serving] : []) as never;
    });
    renderWith(<StaffQueueBlock staffInfo={staffInfo} services={[{ id: 'svc-1', name_ru: 'Стрижка', duration_min: 30, price_from: null, price_to: null }]} />);
    fireEvent.press(await screen.findByTestId('staff-take-client', undefined, WAIT));
    // The only service is chosen already.
    fireEvent.press(await screen.findByTestId('take-client-submit', undefined, WAIT));
    expect(await screen.findByText('Бакыт уже ждёт в очереди.', undefined, WAIT)).toBeTruthy();
    expect(screen.getByText('Позвать: Бакыт')).toBeTruthy();
    fireEvent.press(screen.getByTestId('take-client-anyway'));
    expect(await screen.findByTestId('visit-qr-code', undefined, WAIT)).toBeTruthy();
    const takes = api.mock.calls.filter(([path]) => path === '/api/staff/queue/take').map(([, init]) => init as RequestInit);
    expect(takes.map((init) => JSON.parse(String(init.body)))).toEqual([{ service_ids: ['svc-1'] }, { service_ids: ['svc-1'], confirmed: true }]);
    expect(new Set(takes.map((init) => (init.headers as Record<string, string>)['Idempotency-Key'])).size).toBe(1);
});

describe('the reception', () => {
    const options = {
        branches: [{ id: 'branch-1', name: 'Центр' }],
        staff: [{ id: STAFF, full_name: 'Азамат', branch_id: 'branch-1' }],
        services: [{ id: 'svc-1', name_ru: 'Стрижка', name_ky: null, name_en: null, duration_min: 30, price_from: null, price_to: null, branch_id: 'branch-1' }],
    };
    const onCreate = jest.fn();
    const desk = (initialTab?: 'queue') => renderWith(
        <BookingsWorkspace bizId="biz" timezone="Asia/Bishkek" options={options} staffNotes={new Map()} initialTab={initialTab} onCreate={onCreate} />,
    );

    test('no «Очередь» while the queue is off or the board cannot be read; «Новая запись» is at hand', async () => {
        api.mockResolvedValueOnce(board('off'));
        const off = desk();
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/dashboard/queue?branch_id=branch-1'));
        expect(screen.getByTestId('calendar-stub')).toBeTruthy();
        expect(screen.queryByText('Очередь')).toBeNull();
        fireEvent.press(screen.getByTestId('manage-bookings-new'));
        expect(onCreate).toHaveBeenCalledTimes(1);
        off.unmount();

        api.mockRejectedValueOnce(new Error('HTTP 404'));
        desk();
        await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
        expect(screen.getByTestId('calendar-stub')).toBeTruthy();
        expect(screen.queryByText('Очередь')).toBeNull();
    });

    test('with the queue on: the tabs, the masters, «Убрать» and «Позвать следующего» through the reception routes', async () => {
        api.mockImplementation(async (path: string) => (path.startsWith('/api/dashboard/queue?')
            ? board('staff', [ticket(ENTRY_WAITING, 'waiting', { client_name: 'Бакыт', client_phone: '+996555000111' })])
            : command('removed')) as never);
        desk();
        fireEvent.press(await screen.findByText('Очередь', undefined, WAIT));
        expect(await screen.findByTestId('reception-queue', undefined, WAIT)).toBeTruthy();
        expect(screen.getByText('Азамат')).toBeTruthy();
        expect(screen.getByText('Бакыт')).toBeTruthy();

        // The question is about the queue, and so is the way out of it.
        fireEvent.press(screen.getByTestId(`queue-remove-${ENTRY_WAITING}`));
        fireEvent.press(await screen.findByText('Оставить в очереди'));
        await waitFor(() => expect(screen.queryByTestId('cancel-reason-sheet')).toBeNull());
        expect(api).not.toHaveBeenCalledWith(`/api/dashboard/queue/${ENTRY_WAITING}/remove`, expect.anything());

        fireEvent.press(screen.getByTestId(`queue-remove-${ENTRY_WAITING}`));
        // «Убрать» cancels the booking: the client is told why.
        fireEvent.press(await screen.findByText('Клиент попросил'));
        fireEvent.press(screen.getByTestId('cancel-reason-submit'));
        await waitFor(() => expect(api).toHaveBeenCalledWith(`/api/dashboard/queue/${ENTRY_WAITING}/remove`, expect.objectContaining({
            method: 'POST', body: JSON.stringify({ reason_code: 'client_asked' }),
        })));

        fireEvent.press(screen.getByTestId(`queue-call-next-${STAFF}`));
        await waitFor(() => expect(api).toHaveBeenCalledWith(`/api/dashboard/queue/staff/${STAFF}/call-next`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entry_id: ENTRY_WAITING }),
        }));
    });

    // «Позвать» always brings the person to now (§4.3); the booking it goes over is only told.
    const conflictOf = (conflict: Record<string, unknown>) => ({
        ok: true,
        data: {
            entry: ticket(ENTRY_WAITING, 'called'), changed: true, moved: true,
            conflict: { booking_id: 'b1', start_at: '2026-12-04T09:00:00Z', end_at: '2026-12-04T09:30:00Z', walk_in: false, client_name: null, ...conflict },
        },
    });

    test('a visit that runs into the next booking says whose it is and what to do', async () => {
        api.mockImplementation(async (path: string) => (path.startsWith('/api/dashboard/queue?')
            ? board('staff', [ticket(ENTRY_WAITING, 'waiting')])
            : conflictOf({ kind: 'upcoming', client_name: 'Айгуль' })) as never);
        desk('queue');
        fireEvent.press(await screen.findByTestId(`queue-call-${ENTRY_WAITING}`, undefined, WAIT));
        expect(await screen.findByText('Впереди запись: Айгуль, 15:00–15:30. Визит из очереди заходит на её время: предупредите клиента или закончите раньше.', undefined, WAIT)).toBeTruthy();
    });

    test('the time of the queue client in the chair: «Готово», not «Не пришёл»', async () => {
        api.mockImplementation(async (path: string) => (path.startsWith('/api/dashboard/queue?')
            ? board('staff', [ticket(ENTRY_WAITING, 'waiting')])
            : conflictOf({ kind: 'current', walk_in: true })) as never);
        desk('queue');
        fireEvent.press(await screen.findByTestId(`queue-call-${ENTRY_WAITING}`, undefined, WAIT));
        expect(await screen.findByText('Это время пока занимает клиент из очереди (15:00–15:30). Оно освободится, когда этот визит закончится: нажмите «Готово».', undefined, WAIT)).toBeTruthy();
    });

    test('somebody booked for this very time: did they come? The answer goes the usual way and the question is gone', async () => {
        const booked = byTime();
        api.mockImplementation(async (path: string) => {
            if (path.startsWith('/api/dashboard/queue?')) return board('staff', [ticket(ENTRY_WAITING, 'waiting')], { bookings: [booked] }) as never;
            if (path === '/api/bookings/by-time/mark-attendance') return { ok: true } as never;
            return conflictOf({ booking_id: 'by-time', start_at: booked.start_at, end_at: booked.end_at, kind: 'current', client_name: 'Айгуль' }) as never;
        });
        desk('queue');
        fireEvent.press(await screen.findByTestId(`queue-call-${ENTRY_WAITING}`, undefined, WAIT));
        expect(await screen.findByText(/^Сейчас время записи: Айгуль, .+ Пришёл ли клиент\?$/, undefined, WAIT)).toBeTruthy();
        fireEvent.press(screen.getByTestId('queue-absent-by-time'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/bookings/by-time/mark-attendance', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ attended: false }),
        }));
        await waitFor(() => expect(screen.queryByText(/Пришёл ли клиент/)).toBeNull());
        expect(screen.getByText(/^Сейчас по записи: Айгуль, /)).toBeTruthy();
    });

    test('the booked client has come already: their time stays theirs, there is nothing to ask', async () => {
        api.mockImplementation(async (path: string) => (path.startsWith('/api/dashboard/queue?')
            ? board('staff', [ticket(ENTRY_WAITING, 'waiting')])
            : conflictOf({ kind: 'current', client_name: 'Айгуль', status: 'paid' })) as never);
        desk('queue');
        fireEvent.press(await screen.findByTestId(`queue-start-${ENTRY_WAITING}`, undefined, WAIT));
        expect(await screen.findByText('Сейчас время записи: Айгуль, 15:00–15:30. Клиент уже пришёл, это время остаётся за ним.', undefined, WAIT)).toBeTruthy();
        expect(screen.queryByTestId('queue-came-b1')).toBeNull();
    });

    test('switched off with people waiting: they are served to the end, nobody new is added', async () => {
        api.mockResolvedValue(board('off', [ticket(ENTRY_WAITING, 'waiting', { client_name: 'Бакыт' })]) as never);
        desk('queue');
        expect(await screen.findByText('Бакыт', undefined, WAIT)).toBeTruthy();
        expect(screen.getByText('Очередь выключена: новых мест нет, текущие дорабатывают до конца дня.')).toBeTruthy();
        expect(screen.queryByTestId('queue-add')).toBeNull();
    });

    test('nobody of the branch takes the queue today: the salon reads how masters get here', async () => {
        const nobody = board('staff');
        api.mockResolvedValue({ ...nobody, data: { ...nobody.data, staff: [] } } as never);
        desk('queue');
        expect(await screen.findByText('Сегодня в этом филиале никто не принимает живую очередь', undefined, WAIT)).toBeTruthy();
        expect(screen.queryByTestId('queue-add')).toBeNull();
    });

    test('«Добавить в очередь» to any master with a name and phone', async () => {
        const from = supabase.from as jest.Mock;
        from.mockImplementation(() => {
            const builder: Record<string, jest.Mock> & { then?: unknown } = {} as never;
            for (const method of ['select', 'eq', 'in']) builder[method] = jest.fn(() => builder);
            builder.then = (resolve: (value: unknown) => void) => resolve({ data: [{ service_id: 'svc-1', staff_id: STAFF, is_active: true }], error: null });
            return builder;
        });
        api.mockImplementation(async (path: string, init?: RequestInit) => {
            if (path === '/api/dashboard/queue' && init?.method === 'POST') return { ok: true, data: { entry: ticket(ENTRY_WAITING, 'waiting'), replayed: false } } as never;
            return board('staff') as never;
        });
        desk('queue');
        fireEvent.press(await screen.findByTestId('queue-add', undefined, WAIT));
        fireEvent.press(await screen.findByText('Любой мастер', undefined, WAIT));
        fireEvent.press(await screen.findByText('Стрижка · 30 мин', undefined, WAIT));
        fireEvent.press(screen.getByText('Имя'));
        fireEvent.changeText(screen.getByTestId('queue-add-name'), 'Бакыт');
        fireEvent.changeText(screen.getByTestId('queue-add-phone'), '+996555000111');
        fireEvent.press(screen.getByTestId('queue-add-submit'));
        await waitFor(() => {
            const post = api.mock.calls.find(([path, init]) => path === '/api/dashboard/queue' && (init as RequestInit)?.method === 'POST');
            expect(post).toBeTruthy();
            expect(JSON.parse((post![1] as RequestInit).body as string)).toEqual({
                branch_id: 'branch-1', service_ids: ['svc-1'], client_name: 'Бакыт', client_phone: '+996555000111',
            });
            expect(((post![1] as RequestInit).headers as Record<string, string>)['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
        });
    });
});

/**
 * The live queue screens (docs/WALK_IN_QUEUE.md §11): the master's block on the workspace and the reception's
 * «Очередь» in «Записи». Hidden while the queue is off; commands go to
 * the right route; the board is polled only while the screen is in front.
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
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

const board = (mode: string, entries: unknown[] = []) => ({
    ok: true,
    data: {
        queue_day: '2026-12-04',
        settings: { mode, max_waiting: 5, max_wait_min: 120, call_timeout_min: 5, join_radius_m: 500, requires_shift: true },
        staff: [{ staff_id: STAFF, name: 'Азамат', working_today: true, shift: 'open', entries }],
    },
});

const command = (status: string) => ({ ok: true, data: { entry: ticket(ENTRY_WAITING, status), changed: true, moved: false, conflict: null } });

function renderWith(node: React.ReactElement) {
    return render(<QueryClientProvider client={createTestQueryClient()}>{node}</QueryClientProvider>);
}

const getCalls = (path: string) => api.mock.calls.filter(([endpoint, init]) => endpoint === path && !(init as RequestInit | undefined)?.method);

beforeEach(() => {
    api.mockReset();
    mockFocused = true;
    (supabase.auth.getSession as jest.Mock).mockResolvedValue({ data: { session: { user: { id: 'user-1' } } } });
});

afterEach(() => {
    jest.useRealTimers();
});

describe('the master\'s queue block', () => {
    test('hidden while the queue is off and when the first read fails', async () => {
        api.mockResolvedValueOnce(board('off'));
        const off = renderWith(<StaffQueueBlock staffInfo={staffInfo} services={[]} />);
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/staff/queue', { headers: { 'x-kezek-staff-id': STAFF } }));
        expect(screen.queryByTestId('staff-queue')).toBeNull();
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

        fireEvent.press(screen.getByTestId(`queue-remove-${ENTRY_WAITING}`));
        // «Убрать» cancels the booking: the client is told why.
        fireEvent.press(await screen.findByText('Клиент попросил'));
        fireEvent.press(screen.getByTestId('cancel-reason-submit'));
        await waitFor(() => expect(api).toHaveBeenCalledWith(`/api/dashboard/queue/${ENTRY_WAITING}/remove`, expect.objectContaining({
            method: 'POST', body: JSON.stringify({ reason_code: 'client_asked' }),
        })));

        fireEvent.press(screen.getByTestId(`queue-call-next-${STAFF}`));
        await waitFor(() => expect(api).toHaveBeenCalledWith(`/api/dashboard/queue/staff/${STAFF}/call-next`, { method: 'POST' }));
    });

    test('a conflict of «Позвать» is shown under the master', async () => {
        api.mockImplementation(async (path: string) => (path.startsWith('/api/dashboard/queue?')
            ? board('staff', [ticket(ENTRY_WAITING, 'waiting')])
            : { ok: true, data: { entry: ticket(ENTRY_WAITING, 'called'), changed: true, moved: false, conflict: { start_at: '2026-12-04T09:00:00Z', client_name: 'Айгуль' } } }) as never);
        desk('queue');
        fireEvent.press(await screen.findByTestId(`queue-call-${ENTRY_WAITING}`, undefined, WAIT));
        expect(await screen.findByText('В это время запись Айгуль (15:00). Отметьте её «Не пришёл», чтобы освободить время, или позовите клиента без переноса', undefined, WAIT)).toBeTruthy();
    });

    test('a conflict with the queue client in the chair says «Готово», not «Не пришёл»', async () => {
        api.mockImplementation(async (path: string) => (path.startsWith('/api/dashboard/queue?')
            ? board('staff', [ticket(ENTRY_WAITING, 'waiting')])
            : { ok: true, data: { entry: ticket(ENTRY_WAITING, 'called'), changed: true, moved: false, conflict: { start_at: '2026-12-04T09:00:00Z', walk_in: true, client_name: null } } }) as never);
        desk('queue');
        fireEvent.press(await screen.findByTestId(`queue-call-${ENTRY_WAITING}`, undefined, WAIT));
        expect(await screen.findByText('Это время пока занимает клиент из очереди (15:00). Оно освободится, когда этот визит закончится: нажмите «Готово»', undefined, WAIT)).toBeTruthy();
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

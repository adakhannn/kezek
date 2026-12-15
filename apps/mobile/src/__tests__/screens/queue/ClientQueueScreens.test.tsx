/**
 * The client's live queue screens (docs/WALK_IN_QUEUE.md §11): the «Живая очередь» block of the salon, the join
 * screen (services, masters with their preview line, the confirmation, the position and the Idempotency-Key) and
 * «Моя очередь» with its states, «Выйти из очереди» and the 15 s polling while the screen is in front.
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import * as Location from 'expo-location';
import * as SecureStore from 'expo-secure-store';

import { apiRequest } from '../../../lib/api';
import { supabase } from '../../../lib/supabase';
import ActiveQueueCard from '../../../screens/queue/ActiveQueueCard';
import MyQueueScreen from '../../../screens/queue/MyQueueScreen';
import QueueJoinScreen from '../../../screens/queue/QueueJoinScreen';
import WalkInQueueEntry from '../../../screens/queue/WalkInQueueEntry';
import { createTestQueryClient } from '../../testQueryClient';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'user-1' }, isLoading: false }) }));

let mockFocused = true;
jest.mock('../../../hooks/useScreenFocused', () => ({ useScreenFocused: () => mockFocused }));

const mockNavigation = { navigate: jest.fn(), replace: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() };
let mockParams: Record<string, unknown> = {};
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => mockNavigation,
    useRoute: () => ({ params: mockParams }),
    useFocusEffect: jest.fn(),
}));

const mockConfirm = jest.fn(async () => true);
jest.mock('../../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: mockConfirm }) }));

const BIZ = 'biz-1';
const BRANCH = 'branch-1';
// Literal ids: babel-jest hoists this object with the mock factory above the constants.
const mockPage = {
    business: { id: 'biz-1', slug: 'low-fade', name: 'Low Fade', address: null, phones: null, tz: 'Asia/Bishkek', audience: 'all' },
    branches: [{ id: 'branch-1', name: 'Центр', address: 'Ленина 1' }],
    services: [
        { id: 'svc-1', name_ru: 'Стрижка', duration_min: 30, branch_id: 'branch-1', audience: 'all' },
        { id: 'svc-2', name_ru: 'Борода', duration_min: 20, branch_id: 'branch-1', audience: 'all' },
    ],
    staff: [
        { id: 'staff-1', full_name: 'Азамат', branch_id: 'branch-1' },
        { id: 'staff-2', full_name: 'Бакыт', branch_id: 'branch-1' },
    ],
    promotions: [],
    bookable: true,
};
jest.mock('../../../screens/business/useBusinessPageData', () => ({
    useBusinessPageData: () => ({ data: mockPage, isLoading: false, isError: false, refetch: jest.fn() }),
}));

const api = jest.mocked(apiRequest);
const WAIT = { timeout: 5000 };
jest.setTimeout(20_000);
const ENTRY = '0e1f2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b';

const availability = (extra: Record<string, unknown> = {}) => ({
    ok: true,
    data: { enabled: true, requires_shift: true, branches: [{ branch_id: BRANCH, open_staff: 2, needs_location: false }], ...extra },
});
const soon = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
const option = (staffId: string, extra: Record<string, unknown> = {}) => ({
    staff_id: staffId, available: true, reason: null, eta_start: soon(40), position: 2, waiting_count: 1, ...extra,
});
const ticket = (extra: Record<string, unknown> = {}) => ({
    id: ENTRY, status: 'waiting', close_reason: null, booking_id: 'booking-1', staff_id: 'staff-1',
    start_at: '2026-12-04T08:40:00Z', end_at: '2026-12-04T09:10:00Z', eta_start: '2026-12-04T08:40:00Z',
    position: 3, people_ahead: 2, joined_at: '2026-12-04T08:00:00Z',
    services: [{ id: 'svc-1', name_ru: 'Стрижка', duration_min: 30 }],
    business: { name: 'Low Fade', slug: 'low-fade', tz: 'Asia/Bishkek' },
    branch: { name: 'Центр', address: 'Ленина 1' },
    staff: { id: 'staff-1', name: 'Азамат' },
    ...extra,
});

function renderWith(node: React.ReactElement) {
    return render(<QueryClientProvider client={createTestQueryClient()}>{node}</QueryClientProvider>);
}

const store = new Map<string, string>();
beforeEach(() => {
    api.mockReset();
    mockFocused = true;
    mockParams = {};
    Object.values(mockNavigation).forEach((fn) => fn.mockReset());
    mockConfirm.mockClear();
    store.clear();
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async (key) => store.get(key) ?? null);
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => { store.set(key, value); });
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async (key) => { store.delete(key); });
    (supabase.auth.getSession as jest.Mock).mockResolvedValue({ data: { session: { user: { id: 'user-1' } } } });
});

afterEach(() => {
    jest.useRealTimers();
});

describe('the «Живая очередь» block of the salon', () => {
    test('shown when clients can queue and a master is on shift; the button names the branch', async () => {
        api.mockResolvedValue(availability() as never);
        const onJoin = jest.fn();
        renderWith(<WalkInQueueEntry bizId={BIZ} onJoin={onJoin} />);
        fireEvent.press(await screen.findByTestId('walk-in-queue-entry-join', undefined, WAIT));
        expect(api).toHaveBeenCalledWith(`/api/queue/availability?biz_id=${BIZ}`);
        expect(onJoin).toHaveBeenCalledWith(BRANCH);
    });

    test('hidden while off, without a master on shift, for another branch and on an error', async () => {
        api.mockResolvedValueOnce({ ok: true, data: { enabled: false, requires_shift: false, branches: [] } } as never);
        const off = renderWith(<WalkInQueueEntry bizId={BIZ} onJoin={jest.fn()} />);
        await waitFor(() => expect(api).toHaveBeenCalledTimes(1));
        expect(screen.queryByTestId('walk-in-queue-entry')).toBeNull();
        off.unmount();

        api.mockResolvedValueOnce(availability({ branches: [{ branch_id: BRANCH, open_staff: 0, needs_location: false }] }) as never);
        const closed = renderWith(<WalkInQueueEntry bizId={BIZ} onJoin={jest.fn()} />);
        await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
        expect(screen.queryByTestId('walk-in-queue-entry')).toBeNull();
        closed.unmount();

        api.mockResolvedValueOnce(availability() as never);
        const other = renderWith(<WalkInQueueEntry bizId={BIZ} branchId="branch-2" onJoin={jest.fn()} />);
        await waitFor(() => expect(api).toHaveBeenCalledTimes(3));
        expect(screen.queryByTestId('walk-in-queue-entry')).toBeNull();
        other.unmount();

        api.mockRejectedValueOnce(new Error('HTTP 500'));
        renderWith(<WalkInQueueEntry bizId={BIZ} onJoin={jest.fn()} />);
        await waitFor(() => expect(api).toHaveBeenCalledTimes(4));
        expect(screen.queryByTestId('walk-in-queue-entry')).toBeNull();
    });
});

describe('«Встать в очередь»', () => {
    const routes = (needsLocation: boolean, joinAnswer: () => Promise<unknown> = async () => ({ ok: true, data: { entry: ticket(), replayed: false } })) => {
        api.mockImplementation(async (path: string, init?: RequestInit) => {
            if (path.startsWith('/api/queue/availability')) {
                return availability({ branches: [{ branch_id: BRANCH, open_staff: 2, needs_location: needsLocation }] }) as never;
            }
            if (path.startsWith('/api/queue/preview')) {
                if (path.includes('staff_id=staff-1')) return { ok: true, data: { ...option('staff-1'), options: [] } } as never;
                return {
                    ok: true,
                    data: { ...option('staff-1'), options: [option('staff-1'), option('staff-2', { available: false, reason: 'shift_not_open', eta_start: null })] },
                } as never;
            }
            if (path === '/api/queue/join' && init?.method === 'POST') return joinAnswer() as never;
            throw new Error(`unexpected ${path}`);
        });
    };

    test('services, then the masters by name with their line, the confirmation, the position and the ticket', async () => {
        mockParams = { slug: 'low-fade', branchId: BRANCH };
        routes(true);
        renderWith(<QueueJoinScreen />);
        fireEvent.press(await screen.findByTestId('queue-join-service-svc-1', undefined, WAIT));
        // options[] carry no names: they come from the salon's staff list.
        expect(await screen.findByText('Азамат', undefined, WAIT)).toBeTruthy();
        expect(screen.getByText('Бакыт')).toBeTruthy();
        expect(screen.getByText('Ещё не открыл смену')).toBeTruthy();
        expect(api).toHaveBeenCalledWith(`/api/queue/preview?branch_id=${BRANCH}&any=1&service_id=svc-1`);

        fireEvent.press(screen.getByTestId('queue-join-master-staff-1'));
        await waitFor(() => expect(api).toHaveBeenCalledWith(`/api/queue/preview?branch_id=${BRANCH}&staff_id=staff-1&service_id=svc-1`));
        expect(await screen.findByText(/^Вы встанете в очередь к мастеру Азамат\. Ожидаемое время — \d\d:\d\d\. Перед вами 1 человек\.$/, undefined, WAIT)).toBeTruthy();
        expect(screen.getByText(/Чтобы встать в очередь, нужно быть рядом с филиалом/)).toBeTruthy();

        jest.mocked(Location.getCurrentPositionAsync).mockResolvedValueOnce({ coords: { latitude: 40.51, longitude: 72.8, accuracy: 25 } } as never);
        fireEvent.press(screen.getByTestId('queue-join-submit'));
        await waitFor(() => expect(mockNavigation.replace).toHaveBeenCalledWith('MyQueue', { entryId: ENTRY }));
        const join = api.mock.calls.find(([path]) => path === '/api/queue/join')!;
        const init = join[1] as RequestInit;
        expect(JSON.parse(init.body as string)).toEqual({ branch_id: BRANCH, staff_id: 'staff-1', service_ids: ['svc-1'], lat: 40.51, lon: 72.8, accuracy_m: 25 });
        expect((init.headers as Record<string, string>)['Idempotency-Key']).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    });

    test('a refused position stops the join with a clear text and the administrator', async () => {
        mockParams = { slug: 'low-fade', branchId: BRANCH };
        routes(true);
        renderWith(<QueueJoinScreen />);
        fireEvent.press(await screen.findByTestId('queue-join-service-svc-1', undefined, WAIT));
        await screen.findByText('Азамат', undefined, WAIT);
        jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValueOnce({ status: 'denied', granted: false, canAskAgain: false } as never);
        fireEvent.press(screen.getByTestId('queue-join-submit'));
        expect(await screen.findByText(/Без доступа к геопозиции.*Попросите администратора поставить вас в очередь\./, undefined, WAIT)).toBeTruthy();
        expect(api.mock.calls.some(([path]) => path === '/api/queue/join')).toBe(false);
    });

    test('the server refusal is shown; a retry of the same form reuses the Idempotency-Key', async () => {
        mockParams = { slug: 'low-fade', branchId: BRANCH };
        const { ApiError } = jest.requireActual<typeof import('@shared-client/api')>('@shared-client/api');
        let attempt = 0;
        routes(false, async () => {
            attempt += 1;
            if (attempt === 1) throw new ApiError('К этому мастеру уже много ожидающих. Запишитесь на время.', 409, { ok: false, error: 'walk_in_full', message: 'К этому мастеру уже много ожидающих. Запишитесь на время.' });
            return { ok: true, data: { entry: ticket(), replayed: false } };
        });
        renderWith(<QueueJoinScreen />);
        fireEvent.press(await screen.findByTestId('queue-join-service-svc-1', undefined, WAIT));
        await screen.findByText('Азамат', undefined, WAIT);
        fireEvent.press(screen.getByTestId('queue-join-submit'));
        expect(await screen.findByText('К этому мастеру уже много ожидающих. Запишитесь на время.', undefined, WAIT)).toBeTruthy();
        fireEvent.press(screen.getByTestId('queue-join-problem-book'));
        expect(mockNavigation.navigate).toHaveBeenCalledWith('Booking', expect.objectContaining({ slug: 'low-fade', branch: BRANCH, service: ['svc-1'] }));

        fireEvent.press(screen.getByTestId('queue-join-submit'));
        await waitFor(() => expect(mockNavigation.replace).toHaveBeenCalledWith('MyQueue', { entryId: ENTRY }));
        const keys = api.mock.calls.filter(([path]) => path === '/api/queue/join')
            .map(([, init]) => ((init as RequestInit).headers as Record<string, string>)['Idempotency-Key']);
        expect(keys).toHaveLength(2);
        expect(keys[1]).toBe(keys[0]);
        // Without needs_location no position is sent.
        expect(JSON.parse((api.mock.calls.find(([path]) => path === '/api/queue/join')![1] as RequestInit).body as string)).not.toHaveProperty('lat');
    });

    test('a refusal of the whole queue (blocked) tells the client to ask the administrator', async () => {
        mockParams = { slug: 'low-fade', branchId: BRANCH };
        api.mockImplementation(async (path: string) => (path.startsWith('/api/queue/availability')
            ? availability()
            : { ok: true, data: { staff_id: null, available: false, reason: 'blocked', eta_start: null, position: null, waiting_count: null, options: [] } }) as never);
        renderWith(<QueueJoinScreen />);
        fireEvent.press(await screen.findByTestId('queue-join-service-svc-1', undefined, WAIT));
        expect(await screen.findByText(/Попросите администратора поставить вас в очередь/, undefined, WAIT)).toBeTruthy();
        expect(screen.getByTestId('queue-join-submit').props.accessibilityState).toMatchObject({ disabled: true });
    });
});

describe('«Моя очередь»', () => {
    const my = (items: unknown[]) => ({ ok: true, data: { items } });

    test('waiting: the place, the time in the salon zone, the master, the branch with its address, the services', async () => {
        api.mockResolvedValue(my([ticket()]) as never);
        renderWith(<MyQueueScreen />);
        expect(await screen.findByText('Перед вами 2 человека', undefined, WAIT)).toBeTruthy();
        expect(screen.getByText('Ожидаемое время — 14:40')).toBeTruthy();
        expect(screen.getByText('Азамат')).toBeTruthy();
        // The branch name, its short address under it (client design: one KeyValueRow with a detail line).
        expect(screen.getByLabelText('Филиал: Центр, Ленина 1')).toBeTruthy();
        expect(screen.getByText('Стрижка')).toBeTruthy();
        expect(api).toHaveBeenCalledWith('/api/queue/my');
    });

    test('next, called and serving', async () => {
        api.mockResolvedValueOnce(my([ticket({ people_ahead: 0, position: 1 })]) as never);
        const next = renderWith(<MyQueueScreen />);
        expect(await screen.findByText('Вы следующий', undefined, WAIT)).toBeTruthy();
        next.unmount();
        api.mockResolvedValueOnce(my([ticket({ status: 'called', people_ahead: 0 })]) as never);
        const called = renderWith(<MyQueueScreen />);
        expect(await screen.findByText('Мастер готов — подходите', undefined, WAIT)).toBeTruthy();
        called.unmount();
        api.mockResolvedValueOnce(my([ticket({ status: 'serving', people_ahead: null, position: null })]) as never);
        renderWith(<MyQueueScreen />);
        expect(await screen.findByText('У мастера', undefined, WAIT)).toBeTruthy();
        expect(screen.queryByTestId('my-queue-leave')).toBeNull();
    });

    test('a closed ticket explains why and offers the salon; none at all is an empty state; a failure a retry', async () => {
        api.mockResolvedValueOnce(my([ticket({ status: 'expired', close_reason: 'shift_closed', closed_at: '2026-12-04T09:00:00Z' })]) as never);
        const closed = renderWith(<MyQueueScreen />);
        expect(await screen.findByText('Мастер закрыл смену — очередь на сегодня закрыта', undefined, WAIT)).toBeTruthy();
        fireEvent.press(screen.getByTestId('my-queue-salon'));
        expect(mockNavigation.navigate).toHaveBeenCalledWith('Business', { slug: 'low-fade', previewName: 'Low Fade' });
        closed.unmount();

        api.mockResolvedValueOnce(my([]) as never);
        const empty = renderWith(<MyQueueScreen />);
        expect(await screen.findByText('Вы не стоите в очереди', undefined, WAIT)).toBeTruthy();
        empty.unmount();

        api.mockRejectedValueOnce(new Error('HTTP 503'));
        api.mockResolvedValueOnce(my([ticket()]) as never);
        renderWith(<MyQueueScreen />);
        expect(await screen.findByText('Не удалось загрузить ваше место в очереди', undefined, WAIT)).toBeTruthy();
        fireEvent.press(screen.getByText('Повторить'));
        expect(await screen.findByText('Перед вами 2 человека', undefined, WAIT)).toBeTruthy();
    });

    test('«Выйти из очереди» asks first, then leaves and reads the queue again', async () => {
        api.mockImplementation(async (path: string, init?: RequestInit) => (init?.method === 'POST'
            ? { ok: true, data: { entry: ticket({ status: 'left' }), changed: true, moved: false, conflict: null } }
            : my([ticket()])) as never);
        renderWith(<MyQueueScreen />);
        fireEvent.press(await screen.findByTestId('my-queue-leave', undefined, WAIT));
        await waitFor(() => expect(api).toHaveBeenCalledWith(`/api/queue/${ENTRY}/leave`, { method: 'POST' }));
        expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Выйти из очереди?', variant: 'danger' }));
        await waitFor(() => expect(api.mock.calls.filter(([path]) => path === '/api/queue/my').length).toBeGreaterThanOrEqual(2));

        mockConfirm.mockResolvedValueOnce(false);
        api.mockClear();
        fireEvent.press(screen.getByTestId('my-queue-leave'));
        await waitFor(() => expect(mockConfirm).toHaveBeenCalledTimes(2));
        expect(api.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'POST')).toBe(false);
    });

    test('polls every 15 s while in front, not while covered', async () => {
        jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
        api.mockResolvedValue(my([ticket()]) as never);
        const calls = () => api.mock.calls.filter(([path]) => path === '/api/queue/my').length;
        const focused = renderWith(<MyQueueScreen />);
        await waitFor(() => expect(calls()).toBe(1));
        await act(async () => { await jest.advanceTimersByTimeAsync(15_000); });
        await waitFor(() => expect(calls()).toBe(2));
        focused.unmount();

        api.mockClear();
        mockFocused = false;
        renderWith(<MyQueueScreen />);
        await waitFor(() => expect(calls()).toBe(1));
        await act(async () => { await jest.advanceTimersByTimeAsync(45_000); });
        expect(calls()).toBe(1);
    });

    test('the active ticket card of the home and «Мои записи» opens the ticket; nothing without one', async () => {
        api.mockResolvedValueOnce(my([ticket({ status: 'left', closed_at: '2026-12-04T09:00:00Z' })]) as never);
        const none = renderWith(<ActiveQueueCard />);
        await waitFor(() => expect(api).toHaveBeenCalledTimes(1));
        expect(screen.queryByTestId('active-queue-card')).toBeNull();
        none.unmount();

        api.mockResolvedValueOnce(my([ticket()]) as never);
        renderWith(<ActiveQueueCard />);
        fireEvent.press(await screen.findByTestId('active-queue-card', undefined, WAIT));
        expect(screen.getByText('Очередь')).toBeTruthy();
        expect(screen.getByText('Перед вами 2 человека')).toBeTruthy();
        expect(mockNavigation.navigate).toHaveBeenCalledWith('MyQueue', { entryId: ENTRY });
    });
});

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
import { enablePushNotifications } from '../../../lib/pushNotifications';
import { supabase } from '../../../lib/supabase';
import ActiveQueueCard from '../../../screens/queue/ActiveQueueCard';
import MyQueueScreen from '../../../screens/queue/MyQueueScreen';
import QueueHint from '../../../screens/queue/QueueHint';
import QueueJoinScreen from '../../../screens/queue/QueueJoinScreen';
import WalkInQueueEntry from '../../../screens/queue/WalkInQueueEntry';
import { createTestQueryClient } from '../../testQueryClient';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'user-1' }, isLoading: false }) }));
jest.mock('../../../lib/pushNotifications', () => ({
    ...jest.requireActual<typeof import('../../../lib/pushNotifications')>('../../../lib/pushNotifications'),
    enablePushNotifications: jest.fn(),
}));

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
/** What the app reads by itself: the number in the profile and who may join the salon's queue. */
let profilePhone: string | null = null;
let queueMode = 'clients';
beforeEach(() => {
    profilePhone = '+996700111222';
    queueMode = 'clients';
    (supabase.from as jest.Mock).mockImplementation((table: string) => {
        const row: Record<string, jest.Mock> = {
            maybeSingle: jest.fn(async () => ({ data: table === 'profiles' ? { phone: profilePhone } : { walk_in_queue_mode: queueMode }, error: null })),
        };
        for (const method of ['select', 'eq']) row[method] = jest.fn(() => row);
        return row;
    });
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

    test('a salon whose clients do not join by themselves is not asked about at all', async () => {
        queueMode = 'staff';
        renderWith(<WalkInQueueEntry bizId={BIZ} onJoin={jest.fn()} />);
        await waitFor(() => expect(supabase.from).toHaveBeenCalledWith('businesses'));
        await act(async () => { await Promise.resolve(); });
        expect(api).not.toHaveBeenCalled();
        expect(screen.queryByTestId('walk-in-queue-entry')).toBeNull();
    });

    test('«Время», today: the hint of the chosen branch opens the queue, another branch has none', async () => {
        api.mockResolvedValue(availability() as never);
        const onJoin = jest.fn();
        const here = renderWith(<QueueHint bizId={BIZ} branchId={BRANCH} onJoin={onJoin} />);
        fireEvent.press(await screen.findByTestId('booking-queue-hint-join', undefined, WAIT));
        expect(screen.getByText('Вы рядом и хотите раньше? Мастер принимает и без записи.')).toBeTruthy();
        expect(onJoin).toHaveBeenCalledTimes(1);
        here.unmount();

        renderWith(<QueueHint bizId={BIZ} branchId="branch-2" onJoin={onJoin} />);
        await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
        expect(screen.queryByTestId('booking-queue-hint')).toBeNull();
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

    /** The preview of one master, the same for «Любой мастер». */
    const joining = (extra: Record<string, unknown>, top: Record<string, unknown> = {}) => {
        mockParams = { slug: 'low-fade', branchId: BRANCH };
        api.mockImplementation(async (path: string) => {
            if (path.startsWith('/api/queue/availability')) return availability() as never;
            if (path.startsWith('/api/queue/preview')) return { ok: true, data: { ...option('staff-1', extra), ...top, options: path.includes('any=1') ? [option('staff-1', extra)] : [] } } as never;
            return { ok: true, data: { entry: ticket(), replayed: false } } as never;
        });
    };
    const lastJoin = () => api.mock.calls.filter(([path]) => path === '/api/queue/join').at(-1);

    test('a client without a number gives one, as in a booking by time: the salon has somebody to call', async () => {
        profilePhone = null;
        joining({});
        renderWith(<QueueJoinScreen />);
        fireEvent.press(await screen.findByTestId('queue-join-service-svc-1', undefined, WAIT));
        await screen.findByTestId('queue-join-phone', undefined, WAIT);
        fireEvent.press(screen.getByTestId('queue-join-submit'));
        expect(await screen.findByText('Укажите номер телефона: по нему с вами свяжутся, если что-то изменится.', undefined, WAIT)).toBeTruthy();
        expect(lastJoin()).toBeUndefined();

        fireEvent.changeText(screen.getByTestId('queue-join-phone'), '555 000 111');
        fireEvent.press(screen.getByTestId('queue-join-submit'));
        await waitFor(() => expect(mockNavigation.replace).toHaveBeenCalledWith('MyQueue', { entryId: ENTRY }));
        expect(JSON.parse((lastJoin()![1] as RequestInit).body as string)).toMatchObject({ client_phone: '+996555000111' });
    });

    test('a client with a number is not asked for one, and none is sent', async () => {
        joining({});
        renderWith(<QueueJoinScreen />);
        fireEvent.press(await screen.findByTestId('queue-join-service-svc-1', undefined, WAIT));
        await screen.findByText('Азамат', undefined, WAIT);
        expect(screen.queryByTestId('queue-join-phone')).toBeNull();
        fireEvent.press(screen.getByTestId('queue-join-submit'));
        await waitFor(() => expect(lastJoin()).toBeTruthy());
        expect(JSON.parse((lastJoin()![1] as RequestInit).body as string)).not.toHaveProperty('client_phone');
    });

    test('before joining: the bookings ahead, the delay, the own booking today and the first exact time of the chosen master', async () => {
        joining({ booked_ahead: 2, delay_min: 15, online_start: '2026-12-04T10:00:00Z' }, { own_booking: { start_at: '2026-12-04T11:00:00Z', staff_name: 'Азамат' } });
        renderWith(<QueueJoinScreen />);
        fireEvent.press(await screen.findByTestId('queue-join-service-svc-1', undefined, WAIT));
        expect(await screen.findByText(/Перед вами 1 человек\. До вас ещё 2 записи на время\.$/, undefined, WAIT)).toBeTruthy();
        expect(screen.getByText('Мастер задерживается на 15 мин, это уже учтено')).toBeTruthy();
        expect(screen.getByText('Сегодня в 17:00 у вас запись к мастеру Азамат. Место в очереди её не отменяет.')).toBeTruthy();
        expect(screen.getByText('Нужно точное время? Ближайшая запись сегодня в 16:00.')).toBeTruthy();

        fireEvent.press(screen.getByTestId('queue-join-master-staff-1'));
        fireEvent.press(await screen.findByTestId('queue-join-exact-time-book', undefined, WAIT));
        expect(mockNavigation.navigate).toHaveBeenCalledWith('Booking', expect.objectContaining({ slug: 'low-fade', branch: BRANCH, staff: 'staff-1', service: ['svc-1'] }));
    });

    test('a master who is free now needs no exact time', async () => {
        joining({ position: 1, eta_start: soon(0), online_start: '2026-12-04T10:00:00Z' });
        renderWith(<QueueJoinScreen />);
        fireEvent.press(await screen.findByTestId('queue-join-service-svc-1', undefined, WAIT));
        expect(await screen.findByText(/Мастер свободен сейчас/, undefined, WAIT)).toBeTruthy();
        expect(screen.queryByTestId('queue-join-exact-time')).toBeNull();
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
        const inHalfAnHour = new Date(Date.now() + 30 * 60_000).toISOString();
        api.mockResolvedValueOnce(my([ticket({ people_ahead: 0, position: 1, eta_start: inHalfAnHour })]) as never);
        const next = renderWith(<MyQueueScreen />);
        expect(await screen.findByText('Вы следующий', undefined, WAIT)).toBeTruthy();
        next.unmount();
        // Nobody is ahead and the master sits idle.
        api.mockResolvedValueOnce(my([ticket({ people_ahead: 0, position: 1, master_free: true, eta_start: new Date().toISOString() })]) as never);
        const free = renderWith(<MyQueueScreen />);
        expect(await screen.findByText('Мастер свободен, проходите', undefined, WAIT)).toBeTruthy();
        free.unmount();
        api.mockResolvedValueOnce(my([ticket({ status: 'called', people_ahead: 0 })]) as never);
        const called = renderWith(<MyQueueScreen />);
        expect(await screen.findByText('Мастер готов — подходите', undefined, WAIT)).toBeTruthy();
        called.unmount();
        api.mockResolvedValueOnce(my([ticket({ status: 'serving', people_ahead: null, position: null })]) as never);
        renderWith(<MyQueueScreen />);
        expect(await screen.findByText('У мастера', undefined, WAIT)).toBeTruthy();
        expect(screen.queryByTestId('my-queue-leave')).toBeNull();
    });

    test('first in the queue after a booking by time: what comes before and how late the master is', async () => {
        api.mockResolvedValue(my([ticket({ people_ahead: 0, position: 1, booked_ahead: 1, delay_min: 10 })]) as never);
        renderWith(<MyQueueScreen />);
        expect(await screen.findByText('Вы первый в очереди', undefined, WAIT)).toBeTruthy();
        expect(screen.getByText('До вас ещё 1 запись на время')).toBeTruthy();
        expect(screen.getByText('Мастер задерживается на 10 мин, это уже учтено')).toBeTruthy();
    });

    test('a place that will hardly be reached today promises no time and says what to do', async () => {
        api.mockResolvedValue(my([ticket({ fits_today: false })]) as never);
        renderWith(<MyQueueScreen />);
        expect(await screen.findByTestId('my-queue-not-today', undefined, WAIT)).toBeTruthy();
        expect(screen.queryByText(/Ожидаемое время/)).toBeNull();
    });

    test('says how the client will hear that it is their turn', async () => {
        for (const [told_by, text] of [['app', 'Когда подойдёт ваша очередь, пришлём уведомление.'], ['telegram', 'Когда подойдёт ваша очередь, напишем в Telegram.']]) {
            api.mockResolvedValueOnce({ ok: true, data: { items: [ticket({ told_by })] } } as never);
            const view = renderWith(<MyQueueScreen />);
            expect((await screen.findByTestId('my-queue-told', undefined, WAIT)).props.children).toBe(text);
            expect(screen.queryByTestId('my-queue-enable-push')).toBeNull();
            view.unmount();
        }
        // Called: they are reading it. A server without the field says nothing.
        for (const extra of [{ told_by: 'none', status: 'called' }, {}]) {
            api.mockResolvedValueOnce({ ok: true, data: { items: [ticket(extra)] } } as never);
            const view = renderWith(<MyQueueScreen />);
            expect(await screen.findByTestId('my-queue-headline', undefined, WAIT)).toBeTruthy();
            expect(screen.queryByTestId('my-queue-enable-push')).toBeNull();
            expect(screen.queryByTestId('my-queue-told')).toBeNull();
            view.unmount();
        }
    });

    test('nothing reaches the client: «Включить уведомления» right here, then the ticket is read again', async () => {
        api.mockResolvedValue({ ok: true, data: { items: [ticket({ told_by: 'none' })] } } as never);
        jest.mocked(enablePushNotifications).mockResolvedValueOnce('tokenUnavailable').mockResolvedValueOnce('enabled');
        renderWith(<MyQueueScreen />);
        fireEvent.press(await screen.findByTestId('my-queue-enable-push', undefined, WAIT));
        await waitFor(() => expect(enablePushNotifications).toHaveBeenCalledWith('user-1'));
        // It did not work out: nothing changes on the screen.
        await waitFor(() => expect(screen.getByTestId('my-queue-enable-push').props.accessibilityState?.disabled).not.toBe(true));
        expect(api).toHaveBeenCalledTimes(1);

        api.mockResolvedValue({ ok: true, data: { items: [ticket({ told_by: 'app' })] } } as never);
        fireEvent.press(screen.getByTestId('my-queue-enable-push'));
        expect(await screen.findByTestId('my-queue-told', undefined, WAIT)).toBeTruthy();
        expect(screen.queryByTestId('my-queue-not-told')).toBeNull();
    });

    test('called and changed their mind: the client can still leave', async () => {
        api.mockImplementation(async (path: string, init?: RequestInit) => (init?.method === 'POST'
            ? { ok: true, data: { entry: ticket({ status: 'left' }), changed: true, moved: false, conflict: null } }
            : my([ticket({ status: 'called', people_ahead: 0 })])) as never);
        renderWith(<MyQueueScreen />);
        fireEvent.press(await screen.findByTestId('my-queue-leave', undefined, WAIT));
        await waitFor(() => expect(api).toHaveBeenCalledWith(`/api/queue/${ENTRY}/leave`, { method: 'POST' }));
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

    test('«не подошёл», but the client is with the master: «Я у мастера» tells the salon, and the ticket says so', async () => {
        const skipped = (extra: object) => my([ticket({ status: 'skipped', close_reason: 'no_show', closed_at: '2026-12-04T08:45:00Z', here_at: null, here_until: soon(40), ...extra })]);
        api.mockImplementation(async (path: string, init?: RequestInit) => (init?.method === 'POST' ? { ok: true, data: { entry: ticket({ status: 'skipped' }) } } : skipped({})) as never);
        renderWith(<MyQueueScreen />);
        expect((await screen.findByTestId('my-queue-here-text', undefined, WAIT)).props.children).toBe('Вы уже у мастера? Нажмите кнопку: мастер и владелец сразу узнают.');
        api.mockImplementation(async (path: string, init?: RequestInit) => (init?.method === 'POST'
            ? { ok: true, data: { entry: ticket({ status: 'skipped' }) } } : skipped({ here_at: '2026-12-04T08:50:00Z', here_until: null })) as never);
        fireEvent.press(screen.getByTestId('my-queue-here'));
        await waitFor(() => expect(api).toHaveBeenCalledWith(`/api/queue/${ENTRY}/here`, { method: 'POST' }));
        expect(await screen.findByText('Мы сообщили мастеру и владельцу, что вы у мастера.', undefined, WAIT)).toBeTruthy();
        expect(screen.queryByTestId('my-queue-here')).toBeNull();
        // Nobody was asked to confirm: the button changes nothing in the queue.
        expect(mockConfirm).not.toHaveBeenCalled();
    });

    test('«Я у мастера» is not offered once its hour is over, nor for a place the client left', async () => {
        for (const extra of [{ status: 'skipped', close_reason: 'no_show' }, { status: 'left', close_reason: 'client_left' }]) {
            api.mockResolvedValueOnce(my([ticket({ ...extra, closed_at: '2026-12-04T08:45:00Z', here_at: null, here_until: null })]) as never);
            const view = renderWith(<MyQueueScreen />);
            expect(await screen.findByTestId('my-queue-closed', undefined, WAIT)).toBeTruthy();
            expect(screen.queryByTestId('my-queue-here')).toBeNull();
            expect(screen.queryByTestId('my-queue-here-text')).toBeNull();
            view.unmount();
        }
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

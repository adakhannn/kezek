/**
 * Client card step 3 (STEP3_CONTRACT), the screens: «Склеенные карточки» with «Разъединить», «Возможно, тот же
 * клиент» with «Склеить» (the confirm names both cards and the direction, then the root card is shown), the guest
 * data deletion (dialog, last 4 digits, counts), the reception's «Из базы» over the business's clients (QuickDesk and
 * «Добавить в очередь»: «Гость», visits, «Открыть карточку», a guest fills name + phone), the queue ticket → card,
 * and «Удалённый клиент». The endpoints are mocked exactly by the contract.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { apiRequest } from '../../../lib/api';
import { supabase } from '../../../lib/supabase';
import QuickDeskTab from '../../../screens/manage/bookings/QuickDeskTab';
import ManageClientCardScreen from '../../../screens/manage/clients/ManageClientCardScreen';
import { clientCardRef, clientKeyForRef } from '../../../screens/manage/clients/clientsData';
import ManageStaffSlotsScreen from '../../../screens/manageStaff/ManageStaffSlotsScreen';
import AddToQueueSheet from '../../../screens/queue/AddToQueueSheet';
import QueueStaffCard from '../../../screens/queue/QueueStaffCard';
import { holdDate } from '../../heldDate';
import { createTestQueryClient } from '../../testQueryClient';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));

const mockNavigate = jest.fn();
const mockSetParams = jest.fn();
const mockGoBack = jest.fn();
let mockParams: Record<string, unknown> = {};
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate, goBack: mockGoBack, canGoBack: () => true, setParams: mockSetParams, replace: jest.fn() }),
    useRoute: () => ({ params: mockParams }),
}));
const mockShowToast = jest.fn();
const mockConfirm = jest.fn(async (_options: { title: string; message: string }) => true);
jest.mock('../../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: mockConfirm }) }));
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

// The visits of the card are of November 2026, the cards were merged on 10 December.
holdDate('2026-12-12T06:00:00Z');

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const BASE = { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' };
const WAIT = { timeout: 5000 };
const GUEST_PHONE = '+996555000456';

type Call = { endpoint: string; body: Record<string, unknown> };
let calls: Call[] = [];
function mockApi(handler: (endpoint: string, body: Record<string, unknown>) => unknown) {
    api.mockImplementation(async (endpoint: string, options?: RequestInit) => {
        const body = options?.body ? JSON.parse(String(options.body)) : {};
        calls.push({ endpoint, body });
        return handler(endpoint, body);
    });
}
const callsTo = (endpoint: string) => calls.filter((call) => call.endpoint === endpoint);
const httpError = (status: number, details: Record<string, unknown>) => Object.assign(new Error(`HTTP ${status}`), { status, details: { ok: false, ...details } });
const wrap = (node: React.ReactElement) => render(<QueryClientProvider client={createTestQueryClient()}>{node}</QueryClientProvider>);

jest.setTimeout(20000);

beforeEach(() => {
    jest.clearAllMocks();
    calls = [];
    mockParams = { ...BASE };
    mockConfirm.mockImplementation(async () => true);
});

const MANAGER = { role: 'manager', canSeeMoney: true, canManageAllNotes: true, canMerge: true, canDeleteGuestData: true };
const card = (patch: Record<string, unknown> = {}) => ({
    ok: true,
    timezone: 'Asia/Bishkek',
    viewer: MANAGER,
    client: { key: 'a:u-1', kind: 'account', name: 'Айпери', phone: '+996555123456', email: null, firstVisitAt: '2026-01-10T06:00:00Z' },
    summary: { lastVisitAt: '2026-11-27T13:00:00Z', visits: 2, noShows: 0, cancellations: 0, spent: 7300, favoriteStaffName: null, favoriteServiceName: null },
    upcoming: [],
    history: [],
    historyTotal: 0,
    packages: [],
    notes: [],
    merged: [],
    suggestions: [],
    ...patch,
});
const guestCard = (patch: Record<string, unknown> = {}) => card({
    client: { key: `p:${GUEST_PHONE}`, kind: 'guest', name: 'Айпери', phone: GUEST_PHONE, email: null, firstVisitAt: '2026-03-01T06:00:00Z', maskedPhone: '+996 *** 0456' },
    ...patch,
});
const openCard = (key: string) => { mockParams = { ...BASE, clientRef: clientCardRef(key) }; };

describe('merged cards', () => {
    test('each merged card: masked phone, date, who; «Разъединить» is confirmed, posted, and the card read again', async () => {
        openCard('a:u-1');
        let merged = [{ key: `p:${GUEST_PHONE}`, kind: 'guest', maskedPhone: '+996 *** *** 456', mergedAt: '2026-12-10T08:00:00Z', mergedByName: 'Айгуль' }];
        mockApi((endpoint) => {
            if (endpoint === '/api/dashboard/clients/unmerge') { merged = []; return { ok: true, rootKey: 'a:u-1' }; }
            return card({ merged });
        });
        wrap(<ManageClientCardScreen />);

        const block = await screen.findByTestId('client-merged', undefined, WAIT);
        expect(within(block).getByText('Склеенные карточки')).toBeTruthy();
        expect(within(block).getByText('+996 *** *** 456')).toBeTruthy();
        expect(within(block).getByText('Склеено 10 дек. · кто: Айгуль')).toBeTruthy();

        fireEvent.press(screen.getByTestId('client-unmerge-0'));
        await waitFor(() => expect(callsTo('/api/dashboard/clients/unmerge')).toEqual([{ endpoint: '/api/dashboard/clients/unmerge', body: { bizId: 'biz-1', key: `p:${GUEST_PHONE}` } }]), WAIT);
        expect(mockConfirm.mock.calls[0][0].message).toContain('+996 *** *** 456');
        expect(mockConfirm.mock.calls[0][0].message).toContain('«Айпери»');
        await waitFor(() => expect(screen.queryByTestId('client-merged')).toBeNull(), WAIT);
        expect(mockShowToast).toHaveBeenCalledWith('Карточки разъединены', 'success');
        // The root is the open card: it is read again, not replaced.
        expect(mockSetParams).not.toHaveBeenCalled();
    });

    test('an unmerge answer naming another root switches to it', async () => {
        openCard('a:u-1');
        mockApi((endpoint) => (endpoint === '/api/dashboard/clients/unmerge'
            ? { ok: true, rootKey: 'a:u-9' }
            : card({ merged: [{ key: `p:${GUEST_PHONE}`, kind: 'guest', maskedPhone: '+996 *** 0456', mergedAt: null, mergedByName: null }] })));
        wrap(<ManageClientCardScreen />);
        fireEvent.press(await screen.findByTestId('client-unmerge-0', undefined, WAIT));
        await waitFor(() => expect(mockSetParams).toHaveBeenCalledTimes(1), WAIT);
        expect(clientKeyForRef((mockSetParams.mock.calls[0][0] as { clientRef: string }).clientRef)).toBe('a:u-9');
    });

    test('a declined confirm sends nothing; a 409 shows the reason', async () => {
        openCard('a:u-1');
        mockApi((endpoint) => {
            if (endpoint === '/api/dashboard/clients/unmerge') throw httpError(409, { error: 'conflict', code: 'CLIENT_MERGE_INVALID', details: { code: 'CLIENT_MERGE_INVALID' } });
            return card({ merged: [{ key: `p:${GUEST_PHONE}`, kind: 'guest', maskedPhone: '+996 *** *** 456', mergedAt: null, mergedByName: null }] });
        });
        wrap(<ManageClientCardScreen />);
        mockConfirm.mockImplementationOnce(async () => false);
        fireEvent.press(await screen.findByTestId('client-unmerge-0', undefined, WAIT));
        await waitFor(() => expect(mockConfirm).toHaveBeenCalledTimes(1), WAIT);
        expect(callsTo('/api/dashboard/clients/unmerge')).toHaveLength(0);

        fireEvent.press(screen.getByTestId('client-unmerge-0'));
        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Эти карточки сейчас нельзя склеить или разъединить — обновите экран', 'error'), WAIT);
    });
});

describe('«Возможно, тот же клиент»', () => {
    const suggestion = { key: 'a:u-7', kind: 'account', name: 'Айпери', maskedPhone: '+996 *** *** 789', visits: 5, lastVisitAt: '2026-11-02T06:00:00Z' };

    test('a guest card: the guest goes into the account; the confirm names both, then the root card is shown', async () => {
        openCard(`p:${GUEST_PHONE}`);
        mockApi((endpoint) => (endpoint === '/api/dashboard/clients/merge' ? { ok: true, rootKey: 'a:u-7' } : guestCard({ suggestions: [suggestion] })));
        wrap(<ManageClientCardScreen />);

        const block = await screen.findByTestId('client-suggestions', undefined, WAIT);
        expect(within(block).getByText('Возможно, тот же клиент')).toBeTruthy();
        expect(within(block).getByText('+996 *** *** 789 · 5 визитов · Последний визит: 2 нояб.')).toBeTruthy();
        expect(within(block).getByText('Открытая карточка войдёт в эту')).toBeTruthy();

        fireEvent.press(screen.getByTestId('client-merge-0'));
        await waitFor(() => expect(mockConfirm).toHaveBeenCalled(), WAIT);
        await waitFor(() => expect(callsTo('/api/dashboard/clients/merge')).toHaveLength(1), WAIT);
        expect(callsTo('/api/dashboard/clients/merge')[0].body).toEqual({ bizId: 'biz-1', sourceKey: `p:${GUEST_PHONE}`, targetKey: 'a:u-7' });
        expect(mockConfirm.mock.calls[0][0].message).toBe(
            'Карточка «Айпери» (гость, +996 *** 0456) войдёт в карточку «Айпери» (с аккаунтом, +996 *** *** 789). Записи, визиты, пакеты и заметки будут видны в одной карточке. Отменить можно кнопкой «Разъединить».',
        );
        await waitFor(() => expect(mockSetParams).toHaveBeenCalledTimes(1), WAIT);
        const { clientRef } = mockSetParams.mock.calls[0][0] as { clientRef: string };
        expect(clientKeyForRef(clientRef)).toBe('a:u-7');
        expect(clientRef).not.toMatch(/996/);
    });

    test('an account card: the suggested guest goes into it; account suggestions are never offered', async () => {
        openCard('a:u-1');
        mockApi((endpoint) => (endpoint === '/api/dashboard/clients/merge'
            ? { ok: true, rootKey: 'a:u-1' }
            : card({ suggestions: [suggestion, { key: `p:${GUEST_PHONE}`, kind: 'guest', name: 'Айпери', maskedPhone: '+996 *** *** 456', visits: 1, lastVisitAt: null }] })));
        wrap(<ManageClientCardScreen />);

        const block = await screen.findByTestId('client-suggestions', undefined, WAIT);
        expect(within(block).queryByText(/789/)).toBeNull();
        expect(within(block).getByText('Эта карточка войдёт в открытую')).toBeTruthy();
        fireEvent.press(screen.getByTestId('client-merge-0'));
        await waitFor(() => expect(callsTo('/api/dashboard/clients/merge')[0]?.body).toEqual({ bizId: 'biz-1', sourceKey: `p:${GUEST_PHONE}`, targetKey: 'a:u-1' }), WAIT);
        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Карточки склеены', 'success'), WAIT);
    });

    test('a master and a manager without canMerge see no merge blocks and no deletion', async () => {
        openCard(`p:${GUEST_PHONE}`);
        mockApi(() => guestCard({
            viewer: { role: 'staff', canSeeMoney: false, canManageAllNotes: false, canMerge: true, canDeleteGuestData: true },
            suggestions: [suggestion],
            merged: [{ key: 'p:+996700000001', kind: 'guest', maskedPhone: '+996 *** *** 001' }],
        }));
        const view = wrap(<ManageClientCardScreen />);
        expect(await screen.findByTestId('client-card-screen', undefined, WAIT)).toBeTruthy();
        expect(screen.queryByTestId('client-suggestions')).toBeNull();
        expect(screen.queryByTestId('client-merged')).toBeNull();
        expect(screen.queryByTestId('client-delete-zone')).toBeNull();
        view.unmount();

        mockApi(() => guestCard({ viewer: { role: 'manager', canSeeMoney: true, canManageAllNotes: true }, suggestions: [suggestion] }));
        wrap(<ManageClientCardScreen />);
        expect(await screen.findByTestId('client-card-screen', undefined, WAIT)).toBeTruthy();
        expect(screen.queryByTestId('client-suggestions')).toBeNull();
        expect(screen.queryByTestId('client-delete-zone')).toBeNull();
    });
});

describe('guest data deletion', () => {
    test('dialog → last 4 digits (checked) → POST → counts → back', async () => {
        openCard(`p:${GUEST_PHONE}`);
        mockApi((endpoint) => (endpoint === '/api/dashboard/clients/delete-guest-data'
            ? { ok: true, bookings: 4, reviews: 1, queue: 2, notes: 5 }
            : guestCard()));
        wrap(<ManageClientCardScreen />);

        fireEvent.press(await screen.findByTestId('client-delete-data', undefined, WAIT));
        await waitFor(() => expect(mockConfirm).toHaveBeenCalledTimes(1), WAIT);
        expect(mockConfirm.mock.calls[0][0].title).toBe('Удалить данные клиента?');
        const digits = await screen.findByTestId('client-delete-digits');
        expect(screen.getByTestId('client-delete-submit').props.accessibilityState).toMatchObject({ disabled: true });

        fireEvent.changeText(digits, '1-2-3-4');
        fireEvent.press(screen.getByTestId('client-delete-submit'));
        expect(screen.getByText('Цифры не совпадают с телефоном клиента')).toBeTruthy();
        expect(callsTo('/api/dashboard/clients/delete-guest-data')).toHaveLength(0);

        fireEvent.changeText(screen.getByTestId('client-delete-digits'), '0456');
        fireEvent.press(screen.getByTestId('client-delete-submit'));
        await waitFor(() => expect(callsTo('/api/dashboard/clients/delete-guest-data')).toEqual([
            { endpoint: '/api/dashboard/clients/delete-guest-data', body: { bizId: 'biz-1', key: `p:${GUEST_PHONE}`, confirmLast4: '0456' } },
        ]), WAIT);
        const result = await screen.findByTestId('client-delete-result');
        expect(within(result).getByText('Обезличено 4 записи')).toBeTruthy();
        expect(within(result).getByText('Обезличен 1 отзыв')).toBeTruthy();
        expect(within(result).getByText('Обезличено 2 места в очереди')).toBeTruthy();
        expect(within(result).getByText('Удалено 5 заметок')).toBeTruthy();
        fireEvent.press(screen.getByTestId('client-delete-close'));
        expect(mockGoBack).toHaveBeenCalled();
    });

    test('only on a guest card with the flag; a server refusal is shown in the sheet', async () => {
        openCard('a:u-1');
        mockApi(() => card());
        const view = wrap(<ManageClientCardScreen />);
        expect(await screen.findByTestId('client-card-screen', undefined, WAIT)).toBeTruthy();
        expect(screen.queryByTestId('client-delete-zone')).toBeNull();
        view.unmount();

        openCard(`p:${GUEST_PHONE}`);
        mockApi((endpoint) => {
            if (endpoint === '/api/dashboard/clients/delete-guest-data') throw httpError(400, { error: 'validation', code: 'CLIENT_DELETE_NOT_GUEST', details: { code: 'CLIENT_DELETE_NOT_GUEST' } });
            return guestCard();
        });
        wrap(<ManageClientCardScreen />);
        fireEvent.press(await screen.findByTestId('client-delete-data', undefined, WAIT));
        fireEvent.changeText(await screen.findByTestId('client-delete-digits'), '0456');
        fireEvent.press(screen.getByTestId('client-delete-submit'));
        expect(await screen.findByText('Удалить данные можно только у гостя без аккаунта')).toBeTruthy();
    });

    test('future bookings: 409 CLIENT_DELETE_HAS_UPCOMING; wrong digits on the server: 400 CLIENT_DELETE_CONFIRM_MISMATCH', async () => {
        openCard(`p:${GUEST_PHONE}`);
        let answer = httpError(409, { error: 'conflict', code: 'CLIENT_DELETE_HAS_UPCOMING', details: { code: 'CLIENT_DELETE_HAS_UPCOMING' } });
        mockApi((endpoint) => {
            if (endpoint === '/api/dashboard/clients/delete-guest-data') throw answer;
            return guestCard();
        });
        wrap(<ManageClientCardScreen />);
        fireEvent.press(await screen.findByTestId('client-delete-data', undefined, WAIT));
        fireEvent.changeText(await screen.findByTestId('client-delete-digits'), '0456');
        fireEvent.press(screen.getByTestId('client-delete-submit'));
        expect(await screen.findByText('У клиента есть будущие записи — сначала отмените их или проведите')).toBeTruthy();
        expect(screen.queryByTestId('client-delete-result')).toBeNull();

        answer = httpError(400, { error: 'validation', code: 'CLIENT_DELETE_CONFIRM_MISMATCH', details: { code: 'CLIENT_DELETE_CONFIRM_MISMATCH' } });
        fireEvent.changeText(screen.getByTestId('client-delete-digits'), '0456');
        fireEvent.press(screen.getByTestId('client-delete-submit'));
        expect(await screen.findByText('Цифры не совпадают с телефоном клиента')).toBeTruthy();
    });

    test('a deleted client reads «Удалённый клиент», not the stored marker', async () => {
        openCard('a:u-1');
        mockApi(() => card({ client: { key: 'a:u-1', kind: 'account', name: 'Удалённый пользователь', phone: null, email: null, firstVisitAt: null } }));
        wrap(<ManageClientCardScreen />);
        expect(await screen.findByText('Удалённый клиент', undefined, WAIT)).toBeTruthy();
        expect(screen.queryByText('Удалённый пользователь')).toBeNull();
    });
});

const LOOKUP = {
    ok: true,
    items: [
        { key: `p:${GUEST_PHONE}`, kind: 'guest', name: 'Айпери', phone: GUEST_PHONE, email: null, visits: 3, lastVisitAt: '2026-11-27T13:00:00Z', accountId: null },
        { key: 'a:u-1', kind: 'account', name: 'Айпери К.', phone: '+996555123456', email: 'a@b.kg', visits: 0, lastVisitAt: null, accountId: 'u-1', isClient: true },
        { key: null, isClient: false, kind: 'account', name: 'Новый Клиент', phone: '+996700000000', email: null, visits: 0, lastVisitAt: null, accountId: 'u-5' },
    ],
};

describe('reception «Из базы»: QuickDesk', () => {
    const options = { branches: [{ id: 'br-1', name: 'Центр' }], staff: [], services: [] };

    test('searches the business\'s clients; «Гость», visits, «Открыть карточку»; a guest fills name and phone', async () => {
        mockApi((endpoint) => (endpoint === '/api/dashboard/clients/lookup' ? LOOKUP : { ok: true, data: [] }));
        wrap(<QuickDeskTab bizId="biz-1" timezone="Asia/Bishkek" options={options as never} staffNotes={new Map()} />);

        fireEvent.press(await screen.findByText('Из базы', undefined, WAIT));
        fireEvent.changeText(screen.getByTestId('desk-client-search'), 'Айпери');
        const guest = await screen.findByTestId('desk-client-found-0', undefined, WAIT);
        expect(callsTo('/api/dashboard/clients/lookup')).toEqual([{ endpoint: '/api/dashboard/clients/lookup', body: { bizId: 'biz-1', q: 'Айпери' } }]);
        expect(calls.some((call) => call.endpoint === '/api/users/search')).toBe(false);
        expect(screen.getByTestId('desk-client-found-0-guest')).toBeTruthy();
        expect(screen.queryByTestId('desk-client-found-1-guest')).toBeNull();
        expect(within(guest).getByText(/3 визита · Последний визит: 27 нояб\./)).toBeTruthy();

        // «Открыть карточку»: the card route carries an in-memory reference, never the phone.
        fireEvent.press(screen.getByTestId('desk-client-found-0-card'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageClientCard', expect.objectContaining({ bizId: 'biz-1' }));
        const params = mockNavigate.mock.calls[0][1] as { clientRef: string };
        expect(JSON.stringify(params)).not.toMatch(/996/);
        expect(clientKeyForRef(params.clientRef)).toBe(`p:${GUEST_PHONE}`);

        // Picking the guest: the new-client form with the name and phone (a guest booking).
        fireEvent.press(guest);
        expect(await screen.findByText('Гость из базы: имя и телефон заполнены, запись будет гостевой.')).toBeTruthy();
        expect(screen.getByTestId('desk-client-name').props.value).toBe('Айпери');
        expect(screen.getByTestId('desk-client-phone').props.value).toBe('555 000 456');
    });

    test('picking an account selects it as before', async () => {
        mockApi((endpoint) => (endpoint === '/api/dashboard/clients/lookup' ? LOOKUP : { ok: true, data: [] }));
        wrap(<QuickDeskTab bizId="biz-1" timezone="Asia/Bishkek" options={options as never} staffNotes={new Map()} />);
        fireEvent.press(await screen.findByText('Из базы', undefined, WAIT));
        fireEvent.changeText(screen.getByTestId('desk-client-search'), 'Айпери');
        fireEvent.press(await screen.findByTestId('desk-client-found-1', undefined, WAIT));
        // The account stays picked in the list and offers the package sale, as before.
        expect(await screen.findByText('Продать пакет')).toBeTruthy();
        expect(screen.queryByTestId('desk-client-name')).toBeNull();
    });

    test('a platform account that is not a client: no «Открыть карточку», still picked as an account', async () => {
        mockApi((endpoint) => (endpoint === '/api/dashboard/clients/lookup' ? LOOKUP : { ok: true, data: [] }));
        wrap(<QuickDeskTab bizId="biz-1" timezone="Asia/Bishkek" options={options as never} staffNotes={new Map()} />);
        fireEvent.press(await screen.findByText('Из базы', undefined, WAIT));
        fireEvent.changeText(screen.getByTestId('desk-client-search'), '+996700000000');
        const row = await screen.findByTestId('desk-client-found-2', undefined, WAIT);
        expect(within(row).getByText(/Аккаунт Kelchi — ещё не ваш клиент/)).toBeTruthy();
        expect(screen.queryByTestId('desk-client-found-2-card')).toBeNull();
        expect(screen.getByTestId('desk-client-found-1-card')).toBeTruthy();
        fireEvent.press(row);
        expect(await screen.findByText('Продать пакет')).toBeTruthy();
    });
});

describe('reception «Из базы»: «Добавить в очередь»', () => {
    const props = {
        visible: true,
        servicesFor: () => [{ key: 'svc-1', label: 'Стрижка · 30 мин' }],
        allowAccount: true,
        bizId: 'biz-1',
        timezone: 'Asia/Bishkek',
    };

    test('a guest fills name and phone (a guest ticket); an account goes as client_id with its contact', async () => {
        mockApi(() => LOOKUP);
        const onSubmit = jest.fn(async () => ({ id: 't-1' }) as never);
        wrap(<AddToQueueSheet {...props} onClose={jest.fn()} onSubmit={onSubmit} onAdded={jest.fn()} />);
        fireEvent.press(screen.getByText('Стрижка · 30 мин'));
        fireEvent.press(screen.getByText('Из базы'));
        fireEvent.changeText(screen.getByTestId('queue-add-search'), 'Айпери');
        fireEvent.press(await screen.findByTestId('queue-add-found-0', undefined, WAIT));
        expect(screen.getByTestId('queue-add-name').props.value).toBe('Айпери');
        fireEvent.press(screen.getByTestId('queue-add-submit'));
        await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ staffId: null, serviceIds: ['svc-1'], client: { client_name: 'Айпери', client_phone: GUEST_PHONE } }), WAIT);
        expect(callsTo('/api/dashboard/clients/lookup')[0].body).toEqual({ bizId: 'biz-1', q: 'Айпери' });

        fireEvent.press(screen.getByText('Из базы'));
        fireEvent.changeText(screen.getByTestId('queue-add-search'), 'Айпери');
        fireEvent.press(await screen.findByTestId('queue-add-found-1', undefined, WAIT));
        fireEvent.press(screen.getByTestId('queue-add-submit'));
        await waitFor(() => expect(onSubmit).toHaveBeenLastCalledWith({ staffId: null, serviceIds: ['svc-1'], client: { client_id: 'u-1', client_phone: '+996555123456' } }), WAIT);
    });

    test('«Открыть карточку» closes the sheet first', async () => {
        mockApi(() => LOOKUP);
        const onClose = jest.fn();
        const onOpenCard = jest.fn();
        wrap(<AddToQueueSheet {...props} onClose={onClose} onOpenCard={onOpenCard} onSubmit={jest.fn()} onAdded={jest.fn()} />);
        fireEvent.press(screen.getByText('Из базы'));
        fireEvent.changeText(screen.getByTestId('queue-add-search'), 'Айпери');
        fireEvent.press(await screen.findByTestId('queue-add-found-1-card', undefined, WAIT));
        expect(onClose).toHaveBeenCalled();
        expect(onOpenCard).toHaveBeenCalledWith('a:u-1');
    });
});

describe('reception «Из базы»: a master\'s free slots (ManageStaffSlotsScreen)', () => {
    test('searches through the lookup, not /api/users/search; a guest fills name + phone; a client opens the card', async () => {
        mockParams = { bizId: 'biz-1', staffId: 'staff-1', staffName: 'Азамат', tz: 'Asia/Bishkek' };
        const from = supabase.from as jest.Mock;
        from.mockImplementation((table: string) => {
            const builder: Record<string, jest.Mock> & { then?: unknown } = {} as never;
            for (const method of ['select', 'eq', 'order', 'in']) builder[method] = jest.fn(() => builder);
            const data = table === 'branches'
                ? [{ id: 'br-1', name: 'Центр', is_active: true }]
                : [{ id: 'svc-1', name_ru: 'Стрижка', duration_min: 30, branch_id: 'br-1', active: true }];
            builder.then = (resolve: (value: unknown) => void) => resolve({ data, error: null });
            return builder;
        });
        (supabase.rpc as jest.Mock).mockResolvedValue({ data: [{ staff_id: 'staff-1', branch_id: 'br-1', start_at: '2030-01-01T05:00:00Z', end_at: '2030-01-01T05:30:00Z' }], error: null });
        mockApi((endpoint) => (endpoint === '/api/dashboard/clients/lookup' ? LOOKUP : { ok: true }));
        wrap(<ManageStaffSlotsScreen />);

        // The only branch and its only service are chosen already.
        fireEvent.press(await screen.findByText(/–/, undefined, WAIT));
        fireEvent.press(await screen.findByText('Существующий', undefined, WAIT));
        fireEvent.changeText(screen.getByPlaceholderText('Поиск: +996..., email, ФИО'), 'Айпери');
        const guest = await screen.findByTestId('slots-client-found-0', undefined, WAIT);
        expect(callsTo('/api/dashboard/clients/lookup')[0].body).toEqual({ bizId: 'biz-1', q: 'Айпери' });
        expect(calls.some((call) => call.endpoint === '/api/users/search')).toBe(false);
        expect(screen.getByTestId('slots-client-found-0-guest')).toBeTruthy();
        expect(screen.queryByTestId('slots-client-found-2-card')).toBeNull();

        fireEvent.press(screen.getByTestId('slots-client-found-1-card'));
        expect(clientKeyForRef((mockNavigate.mock.calls[0][1] as { clientRef: string }).clientRef)).toBe('a:u-1');

        fireEvent.press(guest);
        expect(await screen.findByText('Гость из базы: имя и телефон заполнены, запись будет гостевой.')).toBeTruthy();
        expect(screen.getByDisplayValue('555 000 456')).toBeTruthy();
        expect(screen.getByDisplayValue('Айпери')).toBeTruthy();
    });
});

describe('queue ticket → card', () => {
    const ticket = (id: string, extra: Record<string, unknown>) => ({
        id, status: 'waiting', booking_id: `booking-${id}`, staff_id: 'staff-1', start_at: '2026-12-04T08:40:00Z', end_at: '2026-12-04T09:10:00Z',
        joined_at: new Date().toISOString(), services: [], client_name: null, client_phone: null, ...extra,
    });

    test('a ticket with a phone or an account opens its card; a walk-in without either has no button; the deleted label', () => {
        const onOpenCard = jest.fn();
        const member = {
            staff_id: 'staff-1', name: 'Азамат', working_today: true, shift: 'open', accepts: true, bookings: [], recent: [],
            entries: [
                ticket('t1', { client_name: 'Бакыт', client_phone: '0555 000 456' }),
                ticket('t2', { client_id: 'u-3', client_name: 'Anonymized' }),
                ticket('t3', {}),
            ],
        };
        wrap(
            <QueueStaffCard
                member={member as never}
                timezone="Asia/Bishkek"
                callTimeoutMin={5}
                now={new Date()}
                shifts
                showName
                canRemove
                attendance="both"
                pending={null}
                onNoticeClose={jest.fn()}
                onAttend={jest.fn()}
                onAction={jest.fn()}
                onCallNext={jest.fn()}
                onSkipAndNext={jest.fn()}
                onOpenCard={onOpenCard}
            />,
        );
        fireEvent.press(screen.getByTestId('queue-card-t1'));
        expect(onOpenCard).toHaveBeenLastCalledWith(expect.objectContaining({ id: 't1' }), `p:${GUEST_PHONE}`);
        fireEvent.press(screen.getByTestId('queue-card-t2'));
        expect(onOpenCard).toHaveBeenLastCalledWith(expect.objectContaining({ id: 't2' }), 'a:u-3');
        expect(screen.queryByTestId('queue-card-t3')).toBeNull();
        expect(screen.getByText('Удалённый клиент')).toBeTruthy();
    });
});

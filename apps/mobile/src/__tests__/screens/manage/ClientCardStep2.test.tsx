/**
 * Client card step 2 (STEP2_CONTRACT): the viewer's role on the card (a master sees no business money),
 * the notes (pinned first, author, «изменено», «к визиту», add / edit / delete per the server's flags, the
 * 0/1000 counter, the health warning, a failed save keeps the text, the conflict), and «Важно» badges with one
 * batched pinned call per visible list. The server endpoints are mocked by the contract.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { apiRequest } from '../../../lib/api';
import { supabase } from '../../../lib/supabase';
import { BookingDetailsSections } from '../../../screens/bookingDetails/BookingDetailsSections';
import BookingsListTab from '../../../screens/manage/bookings/BookingsListTab';
import ManageBookingDetailsScreen from '../../../screens/manage/bookings/ManageBookingDetailsScreen';
import ManageClientCardScreen from '../../../screens/manage/clients/ManageClientCardScreen';
import { fetchBookingClient } from '../../../screens/manage/clients/bookingClient';
import { clientCardRef, clientKeyForRef } from '../../../screens/manage/clients/clientsData';
import { resetCurrentBusiness } from '../../../screens/manage/currentBusiness';
import { ShiftQuickSections } from '../../../screens/shiftQuick/ShiftQuickSections';
import { holdDate } from '../../heldDate';
import { createTestQueryClient } from '../../testQueryClient';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../lib/webLinks', () => ({ openWebAsCurrentUser: jest.fn(async () => undefined) }));

const mockNavigate = jest.fn();
let mockParams: Record<string, unknown> = {};
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn(), replace: jest.fn() }),
    useRoute: () => ({ params: mockParams }),
}));
const mockShowToast = jest.fn();
const mockConfirm = jest.fn(async () => true);
jest.mock('../../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: mockConfirm }) }));
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

// The visits of the card are of October and November 2026.
holdDate('2026-12-12T06:00:00Z');

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const rpc = supabase.rpc as jest.Mock;
const BASE = { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' };
const HEALTH = 'Не записывайте сведения о здоровье — аллергии, диагнозы, лекарства. Только предпочтения и детали услуги, например формулу окрашивания.';

type Call = { endpoint: string; body: Record<string, unknown> };
let calls: Call[] = [];
type Handler = (endpoint: string, body: Record<string, unknown>) => unknown;
function mockApi(handler: Handler) {
    api.mockImplementation(async (endpoint: string, options?: RequestInit) => {
        const body = options?.body ? JSON.parse(String(options.body)) : {};
        calls.push({ endpoint, body });
        if (endpoint === '/me/current-business') return { ok: true };
        return handler(endpoint, body);
    });
}
const httpError = (status: number, error = 'x') => Object.assign(new Error(`HTTP ${status}`), { status, details: { ok: false, error } });
const callsTo = (endpoint: string) => calls.filter((call) => call.endpoint === endpoint);

const wrap = (node: React.ReactElement) => render(<QueryClientProvider client={createTestQueryClient()}>{node}</QueryClientProvider>);

jest.setTimeout(20000);

beforeEach(() => {
    jest.clearAllMocks();
    calls = [];
    resetCurrentBusiness();
    mockParams = { ...BASE };
    mockConfirm.mockImplementation(async () => true);
});

const visit = (patch: Record<string, unknown>) => ({
    bookingId: 'b-1', startAt: '2026-11-27T13:00:00Z', endAt: '2026-11-27T14:00:00Z', status: 'paid', branchName: 'Центр', staffName: 'Азамат',
    services: ['Стрижка'], amount: 1200, paidByPackage: false, rating: null, shiftNote: null, ...patch,
});
const note = (patch: Record<string, unknown>) => ({
    id: 'n-1', body: 'Формула 7.1 + 3%', pinned: false, bookingId: null, createdAt: '2026-11-27T13:30:00Z', updatedAt: '2026-11-27T13:30:00Z',
    edited: false, author: { name: 'Азамат', isMe: false }, canEdit: false, canDelete: false, ...patch,
});
const card = (patch: Record<string, unknown> = {}) => ({
    ok: true,
    timezone: 'Asia/Bishkek',
    viewer: { role: 'manager', canSeeMoney: true, canManageAllNotes: true },
    client: { key: 'a:u-1', kind: 'account', name: 'Айпери', phone: '+996555123456', email: null, firstVisitAt: '2026-01-10T06:00:00Z' },
    summary: { lastVisitAt: '2026-11-27T13:00:00Z', visits: 2, noShows: 0, cancellations: 0, spent: 7300, favoriteStaffName: null, favoriteServiceName: null },
    upcoming: [],
    history: [visit({}), visit({ bookingId: 'b-2', startAt: '2026-10-02T05:00:00Z', staffName: 'Бакыт', services: ['Окрашивание'], amount: 3400 })],
    historyTotal: 2,
    packages: [],
    notes: [],
    ...patch,
});
const openCard = (extra: Record<string, unknown> = {}) => { mockParams = { ...BASE, clientRef: clientCardRef('a:u-1'), ...extra }; };

describe('viewer role on the card', () => {
    test('a master: no «Потрачено», no amount of another master\'s visit (no «—» either), own amount shown', async () => {
        openCard();
        mockApi(() => card({
            viewer: { role: 'staff', canSeeMoney: false, canManageAllNotes: false },
            summary: { lastVisitAt: '2026-11-27T13:00:00Z', visits: 2, noShows: 0, cancellations: 0, spent: null, favoriteStaffName: null, favoriteServiceName: null },
            history: [visit({}), visit({ bookingId: 'b-2', startAt: '2026-10-02T05:00:00Z', staffName: 'Бакыт', services: ['Окрашивание'], amount: null })],
        }));
        wrap(<ManageClientCardScreen />);

        expect(await screen.findByText('Айпери', undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByTestId('client-card-spent')).toBeNull();
        expect(screen.queryByText('Потрачено')).toBeNull();
        const own = screen.getByTestId('client-visit-b-1');
        expect(within(own).getByText(/1\s200 сом/)).toBeTruthy();
        const other = screen.getByTestId('client-visit-b-2');
        expect(within(other).queryByText(/сом/)).toBeNull();
        expect(within(other).queryByText(/—/)).toBeNull();
    });

    test('a manager: «Потрачено» and every amount; a step 1 answer (no viewer, no notes) shows no notes block', async () => {
        openCard();
        mockApi(() => {
            const answer: Record<string, unknown> = card();
            delete answer.viewer;
            delete answer.notes;
            return answer;
        });
        wrap(<ManageClientCardScreen />);
        expect(await screen.findByTestId('client-card-spent', undefined, { timeout: 5000 })).toBeTruthy();
        expect(within(screen.getByTestId('client-visit-b-2')).getByText(/3\s400 сом/)).toBeTruthy();
        expect(screen.queryByTestId('client-notes')).toBeNull();
    });
});

describe('notes on the card', () => {
    test('pinned «Важно» first, author, date, «изменено», «к визиту»; buttons only where the server allows', async () => {
        openCard();
        mockApi(() => card({
            notes: [
                note({ id: 'n-old', body: 'Любит короткий фейд', createdAt: '2026-11-01T06:00:00Z', updatedAt: '2026-11-01T06:00:00Z', author: { name: 'Бакыт', isMe: false } }),
                note({ id: 'n-pin', body: 'Чувствительная кожа головы', pinned: true, bookingId: 'b-1', edited: true, author: { name: 'Азамат', isMe: true }, canEdit: true, canDelete: true }),
            ],
        }));
        wrap(<ManageClientCardScreen />);

        const list = await screen.findByTestId('client-notes-list', undefined, { timeout: 5000 });
        const ids = within(list).getAllByTestId(/^client-note-n-/).map((node) => node.props.testID);
        expect(ids).toEqual(['client-note-n-pin', 'client-note-n-old']);
        expect(screen.getByTestId('client-note-pinned-n-pin')).toBeTruthy();
        expect(screen.queryByTestId('client-note-pinned-n-old')).toBeNull();
        const pinnedNote = screen.getByTestId('client-note-n-pin');
        expect(within(pinnedNote).getByText('Вы · 27 нояб. • 19:30 · изменено')).toBeTruthy();
        expect(within(pinnedNote).getByText('к визиту 27 нояб.')).toBeTruthy();
        expect(within(screen.getByTestId('client-note-n-old')).getByText('Бакыт · 1 нояб. • 12:00')).toBeTruthy();
        // Another author's note without rights: no actions (a master cannot edit others' notes).
        expect(screen.getByTestId('client-note-edit-n-pin')).toBeTruthy();
        expect(screen.getByTestId('client-note-delete-n-pin')).toBeTruthy();
        expect(screen.queryByTestId('client-note-edit-n-old')).toBeNull();
        expect(screen.queryByTestId('client-note-delete-n-old')).toBeNull();
    });

    test('empty: «Заметок нет»; the form: health warning, counter, «Важно», Save off when empty; linked to the booking it came from', async () => {
        openCard({ bookingId: 'b-1' });
        mockApi((endpoint, body) => {
            if (endpoint === '/api/dashboard/clients/notes/create') return { ok: true, note: note({ id: 'n-new', body: String(body.body), pinned: true, bookingId: 'b-1', author: { name: null, isMe: true }, canEdit: true, canDelete: true }) };
            return card();
        });
        wrap(<ManageClientCardScreen />);

        expect(await screen.findByText('Заметок нет', undefined, { timeout: 5000 })).toBeTruthy();
        fireEvent.press(screen.getByTestId('client-note-add'));
        expect(screen.getByText(HEALTH)).toBeTruthy();
        expect(screen.getByText('0/1000')).toBeTruthy();
        expect(screen.getByTestId('client-note-form-visit')).toBeTruthy();
        expect(screen.getByText('к визиту 27 нояб.')).toBeTruthy();
        expect(screen.getByTestId('client-note-save').props.accessibilityState).toMatchObject({ disabled: true });

        fireEvent.changeText(screen.getByTestId('client-note-input'), '   ');
        expect(screen.getByTestId('client-note-save').props.accessibilityState).toMatchObject({ disabled: true });
        fireEvent.changeText(screen.getByTestId('client-note-input'), 'x'.repeat(1001));
        expect(screen.getByText('1001/1000')).toBeTruthy();
        expect(screen.getByText('Не больше 1000 символов')).toBeTruthy();
        expect(screen.getByTestId('client-note-save').props.accessibilityState).toMatchObject({ disabled: true });

        fireEvent.changeText(screen.getByTestId('client-note-input'), '  Формула 7.1  ');
        expect(screen.getByText('11/1000')).toBeTruthy();
        fireEvent.press(screen.getByTestId('client-note-pinned'));
        fireEvent.press(screen.getByTestId('client-note-save'));

        await waitFor(() => expect(callsTo('/api/dashboard/clients/notes/create')).toHaveLength(1));
        expect(callsTo('/api/dashboard/clients/notes/create')[0].body).toEqual({ bizId: 'biz-1', key: 'a:u-1', body: 'Формула 7.1', pinned: true, bookingId: 'b-1' });
        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Заметка сохранена', 'success'));
        // The card is re-read after the write.
        await waitFor(() => expect(callsTo('/api/dashboard/clients/card').length).toBeGreaterThanOrEqual(2));
        expect(screen.queryByTestId('client-note-form')).toBeNull();
    });

    test('a network error keeps the typed text and says so; saving again works', async () => {
        openCard();
        let attempts = 0;
        mockApi((endpoint) => {
            if (endpoint === '/api/dashboard/clients/notes/create') {
                attempts += 1;
                if (attempts === 1) throw new Error('Network request failed');
                return { ok: true, note: note({ id: 'n-new' }) };
            }
            return card();
        });
        wrap(<ManageClientCardScreen />);

        fireEvent.press(await screen.findByTestId('client-note-add', undefined, { timeout: 5000 }));
        fireEvent.changeText(screen.getByTestId('client-note-input'), 'Длина до плеч');
        fireEvent.press(screen.getByTestId('client-note-save'));
        expect(await screen.findByText('Нет связи. Текст остался в форме — сохраните ещё раз.')).toBeTruthy();
        expect(screen.getByTestId('client-note-input').props.value).toBe('Длина до плеч');

        fireEvent.press(screen.getByTestId('client-note-save'));
        await waitFor(() => expect(attempts).toBe(2));
        await waitFor(() => expect(screen.queryByTestId('client-note-form')).toBeNull());
    });

    test('conflict: «Заметка изменилась, обновите», the text stays; «Обновить» re-reads and saves over the fresh version', async () => {
        openCard();
        let version = '2026-11-27T13:30:00Z';
        const updates: Record<string, unknown>[] = [];
        mockApi((endpoint, body) => {
            if (endpoint === '/api/dashboard/clients/notes/update') {
                updates.push(body);
                if (body.expectedUpdatedAt !== version) throw httpError(409, 'conflict');
                return { ok: true, note: note({ id: 'n-1', body: String(body.body), updatedAt: '2026-11-28T00:00:00Z', canEdit: true }) };
            }
            return card({ notes: [note({ id: 'n-1', updatedAt: version, canEdit: true, canDelete: true, author: { name: null, isMe: true } })] });
        });
        wrap(<ManageClientCardScreen />);

        fireEvent.press(await screen.findByTestId('client-note-edit-n-1', undefined, { timeout: 5000 }));
        expect(screen.getByTestId('client-note-input').props.value).toBe('Формула 7.1 + 3%');
        // Someone else saved the note meanwhile.
        version = '2026-11-27T20:00:00Z';
        fireEvent.changeText(screen.getByTestId('client-note-input'), 'Формула 7.1 + 6%');
        fireEvent.press(screen.getByTestId('client-note-save'));

        expect(await screen.findByText('Заметка изменилась, обновите. Ваш текст сохранён в форме.')).toBeTruthy();
        expect(updates[0]).toEqual({ bizId: 'biz-1', noteId: 'n-1', body: 'Формула 7.1 + 6%', pinned: false, expectedUpdatedAt: '2026-11-27T13:30:00Z' });
        expect(screen.getByTestId('client-note-input').props.value).toBe('Формула 7.1 + 6%');
        expect(screen.getByTestId('client-note-save').props.accessibilityState).toMatchObject({ disabled: true });

        fireEvent.press(screen.getByTestId('client-note-conflict-refresh'));
        await waitFor(() => expect(screen.queryByText('Заметка изменилась, обновите. Ваш текст сохранён в форме.')).toBeNull());
        expect(screen.getByTestId('client-note-input').props.value).toBe('Формула 7.1 + 6%');
        fireEvent.press(screen.getByTestId('client-note-save'));
        await waitFor(() => expect(updates).toHaveLength(2));
        expect(updates[1]).toMatchObject({ expectedUpdatedAt: '2026-11-27T20:00:00Z', body: 'Формула 7.1 + 6%' });
    });

    test('delete asks first; declined sends nothing, accepted deletes', async () => {
        openCard();
        mockApi((endpoint) => (endpoint === '/api/dashboard/clients/notes/delete' ? { ok: true } : card({ notes: [note({ canDelete: true })] })));
        wrap(<ManageClientCardScreen />);

        mockConfirm.mockImplementationOnce(async () => false);
        fireEvent.press(await screen.findByTestId('client-note-delete-n-1', undefined, { timeout: 5000 }));
        await waitFor(() => expect(mockConfirm).toHaveBeenCalledTimes(1));
        expect(callsTo('/api/dashboard/clients/notes/delete')).toHaveLength(0);

        fireEvent.press(screen.getByTestId('client-note-delete-n-1'));
        await waitFor(() => expect(callsTo('/api/dashboard/clients/notes/delete')).toHaveLength(1));
        expect(callsTo('/api/dashboard/clients/notes/delete')[0].body).toEqual({ bizId: 'biz-1', noteId: 'n-1' });
        expect(mockConfirm).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Удалить заметку?', variant: 'danger' }));
        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Заметка удалена', 'success'));
    });

    test('offline: the note buttons are disabled', async () => {
        openCard();
        mockApi(() => card({ notes: [note({ canEdit: true, canDelete: true })] }));
        const network = jest.requireMock('expo-network') as { useNetworkState: jest.Mock };
        network.useNetworkState.mockReturnValue({ isConnected: false, isInternetReachable: false, type: 'NONE' });
        try {
            wrap(<ManageClientCardScreen />);
            const add = await screen.findByTestId('client-note-add', undefined, { timeout: 5000 });
            expect(add.props.accessibilityState).toMatchObject({ disabled: true });
            expect(screen.getByTestId('client-note-edit-n-1').props.accessibilityState).toMatchObject({ disabled: true });
            expect(screen.getByTestId('client-note-delete-n-1').props.accessibilityState).toMatchObject({ disabled: true });
            expect(screen.getByText('Нет сети — заметки можно изменить, когда связь вернётся.')).toBeTruthy();
        } finally {
            network.useNetworkState.mockReturnValue({ isConnected: true, isInternetReachable: true, type: 'WIFI' });
        }
    });
});

describe('«Важно» badges', () => {
    const listRow = (id: string) => ({
        id, status: 'confirmed', start_at: '2030-01-01T05:00:00Z', end_at: '2030-01-01T05:30:00Z', branch_id: null,
        staff_id: 's-1', client_id: 'u-1', client_name: 'Айбек', client_phone: null, service: { name_ru: 'Стрижка', name_ky: null, name_en: null },
        staff_name: 'Азамат', booking_services: [],
    });

    test('bookings list: one pinned call for the whole page, an icon on the rows that have a pinned note', async () => {
        (supabase.auth.getUser as jest.Mock).mockResolvedValue({ data: { user: null } });
        rpc.mockResolvedValue({ data: { total: 3, rows: [listRow('b-3'), listRow('b-1'), listRow('b-2')] }, error: null });
        mockApi((endpoint) => (endpoint === '/api/dashboard/clients/pinned'
            ? { ok: true, items: [{ bookingId: 'b-1', notes: [{ id: 'n-1', body: 'Любит тишину' }] }] }
            : { ok: true }));
        wrap(<BookingsListTab bizId="biz-1" timezone="Asia/Bishkek" branches={[]} staffNotes={new Map()} />);

        expect(await screen.findByTestId('bookings-pinned-b-1', undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByTestId('bookings-pinned-b-2')).toBeNull();
        expect(screen.queryByText(/любит тишину/)).toBeNull();
        const pinnedCalls = callsTo('/api/dashboard/clients/pinned');
        expect(pinnedCalls).toHaveLength(1);
        expect(pinnedCalls[0].body).toEqual({ bizId: 'biz-1', bookingIds: ['b-1', 'b-2', 'b-3'] });
    });

    test('a failed pinned call shows the list without badges', async () => {
        (supabase.auth.getUser as jest.Mock).mockResolvedValue({ data: { user: null } });
        rpc.mockResolvedValue({ data: { total: 1, rows: [listRow('b-1')] }, error: null });
        mockApi((endpoint) => { if (endpoint === '/api/dashboard/clients/pinned') throw httpError(500); return { ok: true }; });
        wrap(<BookingsListTab bizId="biz-1" timezone="Asia/Bishkek" branches={[]} staffNotes={new Map()} />);
        expect(await screen.findByTestId('bookings-row-b-1', undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByTestId('bookings-pinned-b-1')).toBeNull();
    });

    test('manager booking details: the pinned text; the card opens linked to the booking', async () => {
        mockParams = { ...BASE, bookingId: 'b-1' };
        rpc.mockResolvedValue({ data: { total: 1, rows: [{ ...listRow('b-1'), status: 'paid', start_at: '2020-01-01T05:00:00Z', end_at: '2020-01-01T05:30:00Z' }] }, error: null });
        mockApi((endpoint) => (endpoint === '/api/dashboard/clients/pinned'
            ? { ok: true, items: [{ bookingId: 'b-1', notes: [{ id: 'n-1', body: 'Не трогать чёлку' }, { id: 'n-2', body: 'Только тёплая вода' }] }] }
            : { ok: true }));
        wrap(<ManageBookingDetailsScreen />);

        const notice = await screen.findByTestId('manage-booking-pinned', undefined, { timeout: 5000 });
        expect(notice.props.accessibilityLabel).toBe('Важно: Не трогать чёлку\nТолько тёплая вода');
        expect(callsTo('/api/dashboard/clients/pinned')[0].body).toEqual({ bizId: 'biz-1', bookingIds: ['b-1'] });

        fireEvent.press(screen.getByTestId('manage-booking-client-card'));
        const [route, params] = mockNavigate.mock.calls[0];
        expect(route).toBe('ManageClientCard');
        expect(params).toMatchObject({ bizId: 'biz-1', bookingId: 'b-1' });
        expect(clientKeyForRef(params.clientRef)).toBe('a:u-1');
    });

    test('master\'s booking details: pinned text and «Карточка клиента» (disabled for a guest without a phone)', () => {
        const booking = {
            id: 'b-1', start_at: '2030-01-01T05:00:00Z', end_at: '2030-01-01T05:30:00Z', status: 'confirmed', viewer_role: 'staff',
            client_name: 'Айбек', service: { name_ru: 'Стрижка', duration_min: 30, price_from: null, price_to: null }, staff: null, branch: null, business: null,
        } as unknown as React.ComponentProps<typeof BookingDetailsSections>['booking'];
        const onOpen = jest.fn();
        const props = {
            booking, timelineSteps: [], canCancel: false, isCancelling: false, canReschedule: false, startedNotice: false, benefitRescheduleNotice: false,
            primaryPhone: null, onRepeat: jest.fn(), onCancel: jest.fn(), onReschedule: jest.fn(), onCall: jest.fn(), onWhatsApp: jest.fn(), isStaffView: true,
        };
        const view = wrap(<BookingDetailsSections {...props} pinnedText="Не трогать чёлку" clientCard={{ available: true, onOpen }} />);
        expect(screen.getByTestId('booking-details-pinned').props.accessibilityLabel).toBe('Важно: Не трогать чёлку');
        fireEvent.press(screen.getByTestId('booking-details-client-card'));
        expect(onOpen).toHaveBeenCalledTimes(1);
        view.unmount();

        wrap(<BookingDetailsSections {...props} pinnedText={null} clientCard={{ available: false, onOpen }} />);
        expect(screen.queryByTestId('booking-details-pinned')).toBeNull();
        expect(screen.getByTestId('booking-details-client-card').props.accessibilityState).toMatchObject({ disabled: true });
        expect(screen.getByText('Нет телефона — карточку не собрать')).toBeTruthy();
    });

    test('shift line with a booking: the pinned text and «Карточка клиента»; a line without a booking has neither', () => {
        const onOpenClientCard = jest.fn();
        const noop = jest.fn();
        wrap(
            <ShiftQuickSections
                financeData={{
                    today: {
                        exists: true, status: 'open', items: [
                            { id: 'i-1', clientName: 'Айбек', serviceName: 'Стрижка', serviceAmount: 800, consumablesAmount: 0, bookingId: 'b-1' },
                            { id: 'i-2', clientName: 'С улицы', serviceName: 'Борода', serviceAmount: 400, consumablesAmount: 0, bookingId: null },
                        ],
                        shift: { id: 'sh-1', ledger_revision: 1, shift_date: '2026-12-12', status: 'open', opened_at: '2026-12-12T03:00:00Z', total_amount: 1200, consumables_amount: 0, master_share: 0, salon_share: 0, hours_worked: null, hourly_rate: null, guaranteed_amount: 0 },
                    },
                    staffPercentMaster: 60, staffPercentSalon: 40, hourlyRate: null, currentHoursWorked: null, currentGuaranteedAmount: null, isDayOff: false,
                }}
                refreshing={false}
                isProcessingQueue={false}
                pendingQueueCount={0}
                isOpening={false}
                isClosing={false}
                isAddingClient={false}
                metrics={{ sharesKnown: true, totalAmount: 1200, totalConsumables: 0, finalMasterShare: 720, finalSalonShare: 480, topupAmount: 0, baseMasterShare: 720, currentGuaranteed: 0, totalTips: 0, totalDiscount: 0 }}
                addClientForm={{ showAddClient: false, newClientName: '', newServiceName: '', newServiceAmount: '', newConsumablesAmount: '', newPaymentMethod: 'cash', newTipAmount: '' }}
                addClientActions={{ setShowAddClient: noop, setNewClientName: noop, setNewServiceName: noop, setNewServiceAmount: noop, setNewConsumablesAmount: noop, setNewPaymentMethod: noop, setNewTipAmount: noop, resetForm: noop, submit: noop }}
                onRefresh={async () => undefined}
                onOpenShift={noop}
                onCloseShift={noop}
                onEditClient={noop}
                pinned={{ 'b-1': [{ id: 'n-1', body: 'Не трогать чёлку' }] }}
                onOpenClientCard={onOpenClientCard}
            />,
        );
        expect(screen.getByTestId('shift-line-pinned-b-1').props.accessibilityLabel).toBe('Важно: Не трогать чёлку');
        fireEvent.press(screen.getByTestId('shift-line-card-b-1'));
        expect(onOpenClientCard).toHaveBeenCalledWith('b-1');
        expect(screen.getAllByText('Карточка клиента')).toHaveLength(1);
    });

    test('the master\'s key of a booking comes from their own booking row: account, guest phone, guest without a phone', async () => {
        const from = supabase.from as jest.Mock;
        const stub = (data: unknown) => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data, error: null }) }) }) });
        from.mockReturnValueOnce(stub({ biz_id: 'biz-1', client_id: 'u-1', client_phone: null }));
        await expect(fetchBookingClient('b-1')).resolves.toEqual({ bizId: 'biz-1', key: 'a:u-1' });
        from.mockReturnValueOnce(stub({ biz_id: 'biz-1', client_id: null, client_phone: '0555 12-34-56' }));
        await expect(fetchBookingClient('b-1')).resolves.toEqual({ bizId: 'biz-1', key: 'p:+996555123456' });
        from.mockReturnValueOnce(stub({ biz_id: 'biz-1', client_id: null, client_phone: null }));
        await expect(fetchBookingClient('b-1')).resolves.toEqual({ bizId: 'biz-1', key: null });
        from.mockReturnValueOnce(stub(null));
        await expect(fetchBookingClient('b-1')).resolves.toBeNull();
    });
});

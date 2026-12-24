import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { apiRequest } from '../../../lib/api';
import { MANAGE_MENU, manageMenuFor } from '../../../screens/manage/manageMenu';
import ManageStaffDetailScreen from '../../../screens/manageStaff/ManageStaffDetailScreen';
import ManageStaffFinanceScreen from '../../../screens/manageStaff/ManageStaffFinanceScreen';
import ManageStaffListScreen from '../../../screens/manageStaff/ManageStaffListScreen';
import { createTestQueryClient } from '../../testQueryClient';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../lib/webLinks', () => ({ openWebAsCurrentUser: jest.fn() }));
jest.mock('../../../screens/manage/currentBusiness', () => ({ ensureCurrentBusiness: jest.fn(async () => undefined) }));
jest.mock('../../../lib/supabase', () => {
    const query = { select: jest.fn(), eq: jest.fn(), order: jest.fn() };
    query.select.mockReturnValue(query);
    query.eq.mockReturnValue(query);
    query.order.mockResolvedValue({ data: [], error: null });
    return { supabase: { from: jest.fn(() => query), auth: { getSession: jest.fn() } } };
});

const mockNavigate = jest.fn();
const mockGoBack = jest.fn();
let mockParams: Record<string, unknown> = {};
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate, goBack: mockGoBack }),
    useRoute: () => ({ params: mockParams }),
}));

const mockConfirm = jest.fn();
const mockShowToast = jest.fn();
jest.mock('../../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: mockConfirm }) }));
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;

const LIST = {
    ok: true,
    data: {
        rows: [
            { id: 'staff-1', full_name: 'Азамат Касымов', is_active: true, branch_id: 'b1', branches: { name: 'Центр' } },
            { id: 'staff-2', full_name: 'Бакыт Уулу', is_active: false, branch_id: 'b1', branches: null },
        ],
        pendingInvitationStaffIds: ['staff-2'],
        staffApplications: null,
        business: { name: 'Low Fade', city: null },
    },
};

const DETAIL = {
    ok: true,
    data: {
        staff: { id: 'staff-1', full_name: 'Азамат Касымов', email: null, phone: null, branch_id: 'b1', is_active: true, percent_master: 60, percent_salon: 40, hourly_rate: null },
        branches: [{ id: 'b1', name: 'Центр', is_active: true }],
        reviews: [],
        ratingScore: null,
        ratingWeights: null,
    },
};

const renderWithClient = (node: React.ReactElement) => render(
    <QueryClientProvider client={createTestQueryClient()}>{node}</QueryClientProvider>,
);

beforeEach(() => {
    jest.clearAllMocks();
    mockConfirm.mockResolvedValue(true);
    mockParams = { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' };
    api.mockImplementation(async (endpoint: string) => {
        if (endpoint === '/api/dashboard/staff') return LIST;
        if (endpoint === '/api/dashboard/staff/staff-1') return DETAIL;
        return { ok: true };
    });
});

describe('business tab menu', () => {
    test('staff management is open to every managing role, like /dashboard/staff', () => {
        expect(MANAGE_MENU.find((item) => item.key === 'staff')).toMatchObject({ route: 'ManageStaff' });
        for (const role of ['owner', 'admin'] as const) {
            expect(manageMenuFor(role).map((item) => item.key)).toContain('staff');
        }
    });
});

describe('ManageStaffListScreen (/dashboard/staff)', () => {
    test('a failed list read names the list, not one employee', async () => {
        api.mockImplementation(async (endpoint: string) => {
            if (endpoint === '/api/dashboard/staff') {
                throw Object.assign(new Error('Не удалось загрузить данные сотрудника'), { status: 500 });
            }
            return { ok: true };
        });
        renderWithClient(<ManageStaffListScreen />);
        expect(await screen.findByText('Не удалось загрузить список сотрудников')).toBeTruthy();
        expect(screen.queryByText('Не удалось загрузить данные сотрудника')).toBeNull();
    });

    test('lists the cards with status, branch and the pending invitation', async () => {
        renderWithClient(<ManageStaffListScreen />);
        expect(await screen.findByText('Азамат Касымов')).toBeTruthy();
        expect(screen.getByText('Центр')).toBeTruthy();
        expect(screen.getByText('Филиал не указан')).toBeTruthy();
        expect(screen.getByText('Ожидает подтверждения')).toBeTruthy();
        expect(screen.getByText('Отменить приглашение')).toBeTruthy();
    });

    test('dismissing asks first and then posts the website command', async () => {
        renderWithClient(<ManageStaffListScreen />);
        fireEvent.press(await screen.findByText('Уволить'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/staff/staff-1/dismiss', { method: 'POST' }));
        expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({
            variant: 'danger',
            message: expect.stringMatching(/^Азамат Касымов потеряет доступ/),
        }));
        expect(mockShowToast).toHaveBeenCalledWith('Сотрудник уволен.', 'success');
    });

    test('a declined confirmation sends nothing', async () => {
        mockConfirm.mockResolvedValue(false);
        renderWithClient(<ManageStaffListScreen />);
        fireEvent.press(await screen.findByText('Уволить'));
        await waitFor(() => expect(mockConfirm).toHaveBeenCalled());
        expect(api).not.toHaveBeenCalledWith('/api/staff/staff-1/dismiss', expect.anything());
    });

    test('«Заявки в команду» opens the app screen, not the website (audit U9)', async () => {
        api.mockImplementation(async (endpoint: string) => (endpoint === '/api/dashboard/staff'
            ? { ...LIST, data: { ...LIST.data, staffApplications: { pending: 2 } } }
            : { ok: true }));
        renderWithClient(<ManageStaffListScreen />);
        fireEvent.press(await screen.findByText('Заявки в команду'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageRoleApplications', { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' });
    });

    test('the search filters by name', async () => {
        renderWithClient(<ManageStaffListScreen />);
        await screen.findByText('Азамат Касымов');
        fireEvent.changeText(screen.getByTestId('manage-staff-search'), 'бакыт');
        expect(screen.queryByText('Азамат Касымов')).toBeNull();
        expect(screen.getByText('Бакыт Уулу')).toBeTruthy();
    });

    test('a refused dismissal shows the server answer', async () => {
        api.mockImplementation(async (endpoint: string) => {
            if (endpoint === '/api/dashboard/staff') return LIST;
            throw Object.assign(new Error('У сотрудника есть будущие записи'), { status: 409 });
        });
        renderWithClient(<ManageStaffListScreen />);
        fireEvent.press(await screen.findByText('Уволить'));
        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('У сотрудника есть будущие записи', 'error'));
    });
});

describe('ManageStaffDetailScreen (/dashboard/staff/[id])', () => {
    beforeEach(() => {
        mockParams = { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek', staffId: 'staff-1', staffName: 'Азамат Касымов' };
    });

    test('opens the card pages with the staff params', async () => {
        renderWithClient(<ManageStaffDetailScreen />);
        fireEvent.press(await screen.findByText('Финансы'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageStaffFinance', expect.objectContaining({ staffId: 'staff-1', bizId: 'biz-1' }));
        expect(screen.getByText('Перевод доступен при 2+ активных филиалах')).toBeTruthy();
    });

    test('the split is shown as stored; an unknown percent reads «нет данных», not an invented 60/40 (audit M17)', async () => {
        const view = renderWithClient(<ManageStaffDetailScreen />);
        expect(await screen.findByText('60% / 40%')).toBeTruthy();
        view.unmount();

        api.mockImplementation(async (endpoint: string) => (endpoint === '/api/dashboard/staff/staff-1'
            ? { ...DETAIL, data: { ...DETAIL.data, staff: { ...DETAIL.data.staff, percent_master: null, percent_salon: null } } }
            : { ok: true }));
        renderWithClient(<ManageStaffDetailScreen />);
        expect((await screen.findAllByText('нет данных')).length).toBeGreaterThanOrEqual(2);
        expect(screen.queryByText('60% / 40%')).toBeNull();
        expect(screen.queryByText('60%')).toBeNull();
    });

    test('the card offers a dismissal, confirmed; there is no way to delete the history', async () => {
        renderWithClient(<ManageStaffDetailScreen />);
        fireEvent.press(await screen.findByText('Уволить сотрудника'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/staff/staff-1/dismiss', { method: 'POST' }));
        expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger', message: expect.stringContaining('Азамат Касымов') }));
        expect(mockGoBack).toHaveBeenCalled();
        expect(screen.queryByText('Удалить навсегда')).toBeNull();
    });

    test('saving the profile posts the website body', async () => {
        renderWithClient(<ManageStaffDetailScreen />);
        fireEvent.changeText(await screen.findByTestId('staff-form-master'), '70');
        fireEvent.press(screen.getByText('Сохранить изменения'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/staff/staff-1/update', expect.objectContaining({ method: 'POST' })));
        const call = api.mock.calls.find(([endpoint]) => endpoint === '/api/staff/staff-1/update');
        expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({ percent_master: 70, percent_salon: 30, branch_id: 'b1', is_active: true });
    });
});

describe('the live queue in the master\'s card (docs/WALK_IN_QUEUE.md §5)', () => {
    beforeEach(() => {
        mockParams = { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek', staffId: 'staff-1', staffName: 'Азамат Касымов' };
    });

    test('a master who works by booking only is taken out of the queue', async () => {
        api.mockImplementation(async (endpoint: string) => (endpoint === '/api/dashboard/staff/staff-1' ? { ...DETAIL, data: { ...DETAIL.data, walkIn: { accepts: true } } } : { ok: true }));
        renderWithClient(<ManageStaffDetailScreen />);
        const toggle = await screen.findByTestId('staff-form-walk-in');
        expect(toggle.props.accessibilityState.checked).toBe(true);
        fireEvent.press(toggle);
        fireEvent.press(screen.getByText('Сохранить изменения'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/staff/staff-1/update', expect.objectContaining({ method: 'POST' })));
        const call = api.mock.calls.find(([endpoint]) => endpoint === '/api/staff/staff-1/update');
        expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({ walk_in_enabled: false });
    });

    test('a business without the queue is not asked', async () => {
        renderWithClient(<ManageStaffDetailScreen />);
        expect(await screen.findByTestId('staff-form-master')).toBeTruthy();
        expect(screen.queryByTestId('staff-form-walk-in')).toBeNull();
    });
});

describe('ManageStaffFinanceScreen (/dashboard/staff/[id]/finance)', () => {
    test.each([
        ['today', '\n\nНовые клиенты уже не смогут записаться к этому мастеру на сегодня.\n\nВ очереди 2 человека: с закрытием смены их места отменятся.\n\n'
            + 'Впереди ещё 1 запись, ближайшая в 15:30: с закрытием смены она не отменится, клиент придёт.'],
        ['an earlier day', ''],
    ])('closing the shift of %s says who is still ahead', async (day, line) => {
        const today = new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);
        const date = day === 'today' ? today : '2026-12-05';
        mockParams = { bizId: 'biz-1', staffId: 'staff-1', staffName: 'Азамат Касымов' };
        mockConfirm.mockResolvedValue(false);
        api.mockImplementation(async (endpoint: string) => {
            if (endpoint === '/api/dashboard/queue/staff/staff-1') return { ok: true, data: { waiting: 2, booked_ahead: 1, next_booking_at: `${date}T09:30:00Z` } };
            if (!endpoint.startsWith('/api/staff/finance')) return { ok: true };
            return { ok: true, data: {
                calendar: { date, timezone: 'Asia/Bishkek' },
                today: { exists: true, status: 'open', items: [], shift: {
                    id: 'shift-1', ledger_revision: 2, shift_date: date, opened_at: `${date}T03:00:00Z`, closed_at: null, status: 'open',
                    total_amount: 0, consumables_amount: 0, master_share: 0, salon_share: 0, percent_master: 60, percent_salon: 40,
                } },
                staffPercentMaster: 60, staffPercentSalon: 40, hourlyRate: null, currentHoursWorked: null, currentGuaranteedAmount: null, isDayOff: false,
            } };
        });
        renderWithClient(<ManageStaffFinanceScreen />);
        fireEvent.press(await screen.findByText('Закрыть смену', {}, { timeout: 5000 }));
        await waitFor(() => expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({
            message: `Закрыть смену? Клиентов: 0 · Выручка 0 сом · Мастеру 0 сом. После закрытия добавить клиентов нельзя.${line}`,
        })));
        expect(api.mock.calls.some(([endpoint]) => endpoint === '/api/dashboard/queue/staff/staff-1')).toBe(day === 'today');
    });

    test('closing the shift states the clients, the turnover and what goes to the master', async () => {
        mockParams = { bizId: 'biz-1', staffId: 'staff-1', staffName: 'Азамат Касымов' };
        mockConfirm.mockResolvedValue(false);
        api.mockImplementation(async (endpoint: string) => {
            if (endpoint.startsWith('/api/staff/finance')) {
                return {
                    ok: true,
                    data: {
                        calendar: { date: '2026-12-05', timezone: 'Asia/Bishkek' },
                        today: {
                            exists: true,
                            status: 'open',
                            shift: {
                                id: 'shift-1', ledger_revision: 2, shift_date: '2026-12-05', opened_at: '2026-12-05T03:00:00Z', closed_at: null,
                                status: 'open', total_amount: 0, consumables_amount: 0, master_share: 0, salon_share: 0, percent_master: 60, percent_salon: 40,
                            },
                            items: [
                                { id: 'i1', clientName: 'Клиент 1', serviceName: 'Стрижка', serviceAmount: 500, consumablesAmount: 50 },
                                { id: 'i2', clientName: 'Клиент 2', serviceName: 'Борода', serviceAmount: 300, consumablesAmount: 0 },
                            ],
                        },
                        staffPercentMaster: 60, staffPercentSalon: 40, hourlyRate: null, currentHoursWorked: null,
                        currentGuaranteedAmount: null, isDayOff: false,
                    },
                };
            }
            return { ok: true };
        });
        renderWithClient(<ManageStaffFinanceScreen />);
        fireEvent.press(await screen.findByText('Закрыть смену', {}, { timeout: 5000 }));
        await waitFor(() => expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({
            message: 'Закрыть смену? Клиентов: 2 · Выручка 800 сом · Мастеру 480 сом. После закрытия добавить клиентов нельзя.',
        })));
        expect(screen.getByText('Мастеру за смену')).toBeTruthy();
        expect(screen.getByText('Бизнесу за смену')).toBeTruthy();
    });

    test('a saved booking row is edited (payment, tip) but neither removed nor relinked; its discount is shown', async () => {
        mockParams = { bizId: 'biz-1', staffId: 'staff-1', staffName: 'Азамат Касымов' };
        api.mockImplementation(async (endpoint: string) => {
            if (endpoint.startsWith('/api/staff/finance')) {
                return {
                    ok: true,
                    data: {
                        calendar: { date: '2026-12-05', timezone: 'Asia/Bishkek' },
                        today: {
                            exists: true,
                            status: 'open',
                            shift: {
                                id: 'shift-1', ledger_revision: 2, shift_date: '2026-12-05', opened_at: '2026-12-05T03:00:00Z', closed_at: null,
                                status: 'open', total_amount: 0, consumables_amount: 0, master_share: 0, salon_share: 0, percent_master: 60, percent_salon: 40,
                            },
                            items: [
                                { id: 'i1', clientName: 'Айгуль', serviceName: 'Стрижка', serviceAmount: 400, consumablesAmount: 0, bookingId: 'b-1', paymentMethod: 'cash', tipAmount: 0, discountAmount: 100 },
                                { id: 'i2', clientName: 'Клиент 2', serviceName: 'Борода', serviceAmount: 300, consumablesAmount: 0, bookingId: null },
                            ],
                        },
                        bookings: [{ id: 'b-1', client_name: 'Айгуль', client_phone: null, start_at: '2026-12-05T05:00:00Z', services: { name_ru: 'Стрижка' } }],
                        staffPercentMaster: 60, staffPercentSalon: 40, hourlyRate: null, currentHoursWorked: null,
                        currentGuaranteedAmount: null, isDayOff: false,
                    },
                };
            }
            return { ok: true, data: { shiftId: 'shift-1', revision: 3, items: [] } };
        });
        renderWithClient(<ManageStaffFinanceScreen />);
        fireEvent.press(await screen.findByText('Клиенты (2)', {}, { timeout: 5000 }));

        expect(screen.getByText(/Скидка по акции: 100 сом — оплачивает бизнес/)).toBeTruthy();
        // Only the walk-in row can be removed.
        expect(screen.getAllByText('Удалить')).toHaveLength(1);

        fireEvent.press(screen.getAllByText('Редактировать')[0]);
        expect(screen.getByTestId('staff-finance-booking-locked')).toBeTruthy();
        fireEvent.press(screen.getByTestId('staff-finance-payment-transfer'));
        fireEvent.changeText(screen.getByTestId('shift-line-tip'), '200');
        fireEvent.press(screen.getByText('Сохранить'));

        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/staff/shift/items', expect.objectContaining({ method: 'POST' })));
        const call = api.mock.calls.find(([endpoint]) => endpoint === '/api/staff/shift/items');
        const body = JSON.parse(call?.[1]?.body as string);
        expect(body.items[0]).toEqual({
            id: 'i1', clientName: 'Айгуль', serviceName: 'Стрижка', serviceAmount: 400, consumablesAmount: 0, bookingId: 'b-1', paymentMethod: 'transfer', tipAmount: 200,
        });
    });
});

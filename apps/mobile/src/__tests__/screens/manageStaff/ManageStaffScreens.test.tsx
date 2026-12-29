import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { apiRequest } from '../../../lib/api';
import { openWebAsCurrentUser } from '../../../lib/webLinks';
import { MANAGE_MENU, manageMenuFor } from '../../../screens/manage/manageMenu';
import ManageStaffDetailScreen from '../../../screens/manageStaff/ManageStaffDetailScreen';
import ManageStaffFinanceScreen from '../../../screens/manageStaff/ManageStaffFinanceScreen';
import ManageStaffListScreen from '../../../screens/manageStaff/ManageStaffListScreen';
import { StaffAccess } from '../../../screens/manageStaff/StaffAccess';
import type { StaffAccessState } from '../../../screens/manageStaff/types';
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
    const serveList = (data: Record<string, unknown>) => api.mockImplementation(async (endpoint: string) => (endpoint === '/api/dashboard/staff'
        ? { ...LIST, data: { ...LIST.data, ...data } }
        : { ok: true }));
    const working = (id: string, full_name: string, more: Record<string, unknown> = {}) => ({ id, full_name, is_active: true, branch_id: 'b1', branches: { name: 'Центр' }, ...more });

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

    test('a line says what keeps clients or the master out; the card is one tap away', async () => {
        serveList({
            rows: [
                working('ready', 'Азамат Касымов', { has_services: true, has_schedule: true, has_account: true }),
                working('new', 'Айгуль', { has_services: false, has_schedule: false, has_account: false }),
                working('asked', 'Нурбек', { has_services: true, has_schedule: true, has_account: false }),
            ],
            pendingInvitationStaffIds: ['asked'],
        });
        renderWithClient(<ManageStaffListScreen />);
        const marks = ['Нет услуг', 'Нет графика', 'Нет входа в Kelchi', 'Приглашение отправлено'];
        const marksOf = (id: string) => marks.filter((mark) => within(screen.getByTestId(`manage-staff-${id}`)).queryByText(mark));

        expect(await screen.findByText('Азамат Касымов')).toBeTruthy();
        expect(marksOf('ready')).toEqual([]);
        expect(marksOf('new')).toEqual(['Нет услуг', 'Нет графика', 'Нет входа в Kelchi']);
        expect(marksOf('asked')).toEqual(['Приглашение отправлено']);
        // Everybody works in one branch: its name in every line would say nothing.
        expect(screen.queryByText('Центр')).toBeNull();
        // Three people are found without a search.
        expect(screen.queryByTestId('manage-staff-search')).toBeNull();
        fireEvent.press(screen.getByText('Айгуль'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageStaffDetail', { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek', staffId: 'new', staffName: 'Айгуль' });
    });

    test('with several branches a line names its branch; two cards with one name are told apart by the contact', async () => {
        serveList({
            rows: [
                working('one', 'Айгуль', { phone: '+996555000111' }),
                working('two', 'Айгуль ', { email: 'aigul@example.com', branch_id: 'b2', branches: { name: 'Юг' } }),
                working('three', 'Нурбек', { branches: null }),
            ],
            pendingInvitationStaffIds: [],
        });
        renderWithClient(<ManageStaffListScreen />);
        expect(await screen.findByText('Центр · +996555000111')).toBeTruthy();
        expect(screen.getByText('Юг · aigul@example.com')).toBeTruthy();
        expect(screen.getByText('Филиал не указан')).toBeTruthy();
    });

    test('hidden people are folded; one is brought back from there', async () => {
        renderWithClient(<ManageStaffListScreen />);
        const fold = await screen.findByTestId('manage-staff-hidden');
        expect(within(fold).getByText('Скрытые сотрудники: 1')).toBeTruthy();
        expect(screen.queryByText('Бакыт Уулу')).toBeNull();
        fireEvent.press(fold);
        expect(screen.getByText('Бакыт Уулу')).toBeTruthy();
        fireEvent.press(screen.getByTestId('manage-staff-restore-staff-2'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/staff/staff-2/restore', { method: 'POST' }));
        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(expect.any(String), 'success'));
    });

    test('«Заявки в команду» opens the app screen, not the website (audit U9)', async () => {
        serveList({ staffApplications: { pending: 2 } });
        renderWithClient(<ManageStaffListScreen />);
        fireEvent.press(await screen.findByText('Заявки в команду'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageRoleApplications', { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' });
    });

    test('a long list is searched by name, the hidden ones too', async () => {
        serveList({ rows: [...Array.from({ length: 10 }, (_, index) => working(`m${index}`, `Мастер ${index}`)), ...LIST.data.rows], pendingInvitationStaffIds: [] });
        renderWithClient(<ManageStaffListScreen />);
        fireEvent.changeText(await screen.findByTestId('manage-staff-search'), ' бакыт ');
        expect(screen.queryByText('Азамат Касымов')).toBeNull();
        expect(screen.getByText('Бакыт Уулу')).toBeTruthy();
        fireEvent.changeText(screen.getByTestId('manage-staff-search'), 'никто');
        expect(screen.getByText('Никого не нашли.')).toBeTruthy();
    });
});

describe('ManageStaffDetailScreen (/dashboard/staff/[id])', () => {
    const NO_ACCESS = { has_account: false, own: false, invited: false, link: null };
    const serveCard = (data: Record<string, unknown>, staff: Record<string, unknown> = {}) => api.mockImplementation(async (endpoint: string) => (endpoint === '/api/dashboard/staff/staff-1'
        ? { ...DETAIL, data: { ...DETAIL.data, ...data, staff: { ...DETAIL.data.staff, ...staff } } }
        : { ok: true }));
    const sent = () => JSON.parse(String(api.mock.calls.find(([endpoint]) => endpoint === '/api/staff/staff-1/update')?.[1]?.body));

    beforeEach(() => {
        mockParams = { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek', staffId: 'staff-1', staffName: 'Азамат Касымов' };
    });

    test('opens the card pages with the staff params; one branch offers no transfer', async () => {
        renderWithClient(<ManageStaffDetailScreen />);
        fireEvent.press(await screen.findByText('Финансы'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageStaffFinance', expect.objectContaining({ staffId: 'staff-1', bizId: 'biz-1' }));
        expect(screen.queryByText(/Перевод/)).toBeNull();
        // The link that brings clients straight to this master, with a poster: the page of the website with the master chosen.
        fireEvent.press(screen.getByTestId('manage-staff-share'));
        expect(openWebAsCurrentUser).toHaveBeenCalledWith('/dashboard/share?for=staff-1');
    });

    test('a master without a schedule: the card says so and leads to it', async () => {
        serveCard({ hasSchedule: false, access: NO_ACCESS });
        renderWithClient(<ManageStaffDetailScreen />);
        expect(await screen.findByText('Нет графика работы')).toBeTruthy();
        // Nobody can book by a link yet, so it is not offered.
        expect(screen.queryByTestId('manage-staff-share')).toBeNull();
        fireEvent.press(screen.getByTestId('staff-set-schedule'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageStaffSchedule', expect.objectContaining({ staffId: 'staff-1' }));
        // How the master gets in, with the search of an account for this very card.
        fireEvent.press(screen.getByTestId('staff-access-find'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageStaffNew', expect.objectContaining({ staffId: 'staff-1', staffName: 'Азамат Касымов' }));
    });

    test('a hidden card is brought back from the top; it has neither a dismissal nor an invitation', async () => {
        serveCard({ hasSchedule: false, access: NO_ACCESS }, { is_active: false });
        renderWithClient(<ManageStaffDetailScreen />);
        expect(await screen.findByText('Сотрудник скрыт')).toBeTruthy();
        expect(screen.queryByText('Нет графика работы')).toBeNull();
        expect(screen.queryByTestId('staff-access')).toBeNull();
        expect(screen.queryByTestId('staff-dismiss')).toBeNull();
        fireEvent.press(screen.getByTestId('manage-staff-restore-staff-1'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/staff/staff-1/restore', { method: 'POST' }));
    });

    test('a linked card says whose account it is; another person is taken off it, and the master can be invited again', async () => {
        const account = { name: 'Айбек', contact: 'ai•••@gmail.com', administrator: true };
        serveCard({ access: { ...NO_ACCESS, has_account: true, account } });
        renderWithClient(<ManageStaffDetailScreen />);
        expect(await screen.findByText('Аккаунт: Айбек · ai•••@gmail.com')).toBeTruthy();
        expect(screen.queryByTestId('staff-access-make')).toBeNull();

        mockConfirm.mockResolvedValueOnce(false);
        fireEvent.press(screen.getByTestId('staff-access-detach'));
        await waitFor(() => expect(mockConfirm).toHaveBeenCalledTimes(1));
        expect(api).not.toHaveBeenCalledWith('/api/staff/staff-1/account/detach', expect.anything());
        expect(mockConfirm.mock.calls[0][0]).toMatchObject({ variant: 'danger', title: 'Отключить аккаунт?', message: expect.stringMatching(/карточки «Азамат Касымов»[\s\S]*потеряет и права администратора/) });

        fireEvent.press(screen.getByTestId('staff-access-detach'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/staff/staff-1/account/detach', { method: 'POST' }));
        expect(await screen.findByText('Аккаунт отключён.')).toBeTruthy();
        expect(screen.getByTestId('staff-access-make')).toBeTruthy();
    });

    test('the account that comes by the next link is shown while the card is still open', async () => {
        const linked = (name: string): StaffAccessState => ({ ...NO_ACCESS, has_account: true, account: { name, contact: null, administrator: false } });
        const card = (access: StaffAccessState) => (
            <StaffAccess bizId="biz-1" bizName="Low Fade" tz="Asia/Bishkek" staff={{ id: 'staff-1', name: 'Азамат Касымов' }} access={access} onFind={jest.fn()} onChanged={jest.fn()} />
        );
        const { rerender } = render(card(linked('Айбек')));
        fireEvent.press(screen.getByTestId('staff-access-detach'));
        expect(await screen.findByText('Аккаунт отключён.')).toBeTruthy();
        rerender(card(NO_ACCESS));
        expect(screen.getByText('Аккаунт отключён.')).toBeTruthy();
        rerender(card(linked('Азамат')));
        expect(screen.getByText('Аккаунт: Азамат')).toBeTruthy();
        expect(screen.queryByText('Аккаунт отключён.')).toBeNull();
    });

    test('a refusal to take the account off stays on the card', async () => {
        serveCard({ access: { ...NO_ACCESS, has_account: true, account: { name: null, contact: null, administrator: false } } });
        const read = api.getMockImplementation()!;
        api.mockImplementation(async (endpoint: string, ...rest) => {
            if (endpoint === '/api/staff/staff-1/account/detach') throw Object.assign(new Error('Карточку уже изменили. Откройте её снова.'), { status: 409 });
            return read(endpoint, ...rest);
        });
        renderWithClient(<ManageStaffDetailScreen />);
        fireEvent.press(await screen.findByTestId('staff-access-detach'));
        expect(await screen.findByText('Карточку уже изменили. Откройте её снова.')).toBeTruthy();
        expect(screen.queryByText(/^Аккаунт:/)).toBeNull();
        expect(screen.getByTestId('staff-access-detach')).toBeTruthy();
    });

    test('an older server does not say whose account it is: nothing to press', async () => {
        serveCard({ access: { ...NO_ACCESS, has_account: true } });
        renderWithClient(<ManageStaffDetailScreen />);
        expect(await screen.findByText('Мастер входит в Kelchi со своего телефона и видит свои записи и график.')).toBeTruthy();
        expect(screen.queryByTestId('staff-access-detach')).toBeNull();
    });

    test('the pay is folded under what it is now; one share is typed and the business gets the rest', async () => {
        serveCard({}, { hourly_rate: 150 });
        renderWithClient(<ManageStaffDetailScreen />);
        const pay = await screen.findByTestId('staff-form-pay');
        expect(within(pay).getByText('60% мастеру, 150 сом в час')).toBeTruthy();
        expect(screen.queryByTestId('staff-form-master')).toBeNull();
        fireEvent.press(pay);
        fireEvent.changeText(screen.getByTestId('staff-form-master'), '70');
        expect(screen.getByText(/^Бизнесу останется 30%/)).toBeTruthy();
        fireEvent.press(screen.getByText('Сохранить изменения'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/staff/staff-1/update', expect.objectContaining({ method: 'POST' })));
        expect(sent()).toMatchObject({ percent_master: 70, percent_salon: 30, hourly_rate: 150, branch_id: 'b1', is_active: true });
    });

    test('a wrong field says so under itself and nothing is sent', async () => {
        renderWithClient(<ManageStaffDetailScreen />);
        fireEvent.changeText(await screen.findByTestId('staff-form-name'), ' ');
        fireEvent.changeText(screen.getByTestId('staff-form-email'), 'почта');
        fireEvent.press(screen.getByTestId('staff-form-pay'));
        fireEvent.changeText(screen.getByTestId('staff-form-master'), '120');
        fireEvent.press(screen.getByTestId('staff-form-save'));
        expect(screen.getByText('Укажите имя.')).toBeTruthy();
        expect(screen.getByText('Проверьте адрес почты.')).toBeTruthy();
        expect(screen.getByText('Доля мастера: число от 0 до 100.')).toBeTruthy();
        expect(api).not.toHaveBeenCalledWith('/api/staff/staff-1/update', expect.anything());
        fireEvent.changeText(screen.getByTestId('staff-form-name'), 'Азамат');
        expect(screen.queryByText('Укажите имя.')).toBeNull();
    });

    test('a refused save is explained next to the button and keeps what was typed', async () => {
        api.mockImplementation(async (endpoint: string) => {
            if (endpoint === '/api/dashboard/staff/staff-1') return DETAIL;
            throw Object.assign(new Error('Такой телефон уже есть у другого сотрудника'), { status: 409 });
        });
        renderWithClient(<ManageStaffDetailScreen />);
        fireEvent.changeText(await screen.findByTestId('staff-form-name'), 'Азамат К.');
        fireEvent.press(screen.getByTestId('staff-form-save'));
        expect(await screen.findByText('Такой телефон уже есть у другого сотрудника')).toBeTruthy();
        expect(screen.getByTestId('staff-form-name').props.value).toBe('Азамат К.');
        expect(mockGoBack).not.toHaveBeenCalled();
    });

    test('five reviews are shown, the rest open with a tap', async () => {
        serveCard({ reviews: Array.from({ length: 7 }, (_, index) => ({
            id: `r${index}`, rating: index === 0 ? 3 : 5, comment: `Отзыв ${index}`, client_name: 'Айжан', client_phone: null, service_name: 'Стрижка', start_at: '2026-12-01T05:00:00Z',
        })) });
        renderWithClient(<ManageStaffDetailScreen />);
        expect(await screen.findByText('Отзыв 4')).toBeTruthy();
        expect(screen.queryByText('Отзыв 5')).toBeNull();
        expect(screen.getByText('4.7')).toBeTruthy();
        fireEvent.press(screen.getByText('Показать все отзывы: 7'));
        expect(screen.getByText('Отзыв 6')).toBeTruthy();
        expect(screen.queryByTestId('staff-reviews-all')).toBeNull();
    });

    test('the card offers a dismissal, confirmed; there is no way to delete the history', async () => {
        renderWithClient(<ManageStaffDetailScreen />);
        fireEvent.press(await screen.findByText('Уволить сотрудника'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/staff/staff-1/dismiss', { method: 'POST' }));
        expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger', message: expect.stringMatching(/^Азамат Касымов потеряет доступ/) }));
        await waitFor(() => expect(mockGoBack).toHaveBeenCalled());
        expect(mockShowToast).toHaveBeenCalledWith('Сотрудник уволен.', 'success');
        expect(screen.queryByText('Удалить навсегда')).toBeNull();
    });

    test('a declined question sends nothing', async () => {
        mockConfirm.mockResolvedValue(false);
        renderWithClient(<ManageStaffDetailScreen />);
        fireEvent.press(await screen.findByTestId('staff-dismiss'));
        await waitFor(() => expect(mockConfirm).toHaveBeenCalled());
        expect(api).not.toHaveBeenCalledWith('/api/staff/staff-1/dismiss', expect.anything());
    });

    test('a refused dismissal shows the server answer on the card', async () => {
        api.mockImplementation(async (endpoint: string) => {
            if (endpoint === '/api/dashboard/staff/staff-1') return DETAIL;
            throw Object.assign(new Error('У сотрудника есть будущие записи'), { status: 409 });
        });
        renderWithClient(<ManageStaffDetailScreen />);
        fireEvent.press(await screen.findByTestId('staff-dismiss'));
        expect(await screen.findByText('У сотрудника есть будущие записи')).toBeTruthy();
        expect(mockGoBack).not.toHaveBeenCalled();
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
        expect(await screen.findByTestId('staff-form-name')).toBeTruthy();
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

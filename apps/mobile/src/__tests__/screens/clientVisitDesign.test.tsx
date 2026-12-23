/**
 * A3 of the client redesign (docs/design/CLIENT_DESIGN_DIRECTION.md §4.5, §4.6): booking details,
 * «Мои записи» and the «Для бизнеса» group of Profile. The data and actions are mocked; these tests
 * pin what the client sees and that each control still reaches its existing action.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import { Linking } from 'react-native';

import BookingDetailsScreen from '../../screens/BookingDetailsScreen';
import CabinetScreen from '../../screens/CabinetScreen';
import { CabinetWorkspacesBlock } from '../../screens/cabinet/CabinetWorkspacesBlock';
import { rowStatusVisible } from '../../screens/cabinet/CabinetScreenSections';
import { apiRequest } from '../../lib/api';
import { supabase } from '../../lib/supabase';
import { createTestQueryClient } from '../testQueryClient';

const mockConfirm = jest.fn();
const mockNavigate = jest.fn();
const mockReset = jest.fn();
let mockRole = { isBusinessManager: false, isStaff: false, isSuperAdmin: false };

jest.mock('@react-navigation/native', () => ({
    NavigationContainer: ({ children }: { children: React.ReactNode }) => children,
    useNavigation: () => ({ navigate: mockNavigate, popTo: mockNavigate, goBack: jest.fn(), reset: mockReset, replace: jest.fn(), setOptions: jest.fn() }),
    useRoute: () => ({ params: { id: 'b-1' } }),
}));

jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));

jest.mock('../../lib/offlineBookingsStorage', () => ({
    loadOfflineBookings: jest.fn(async () => null),
    saveOfflineBookings: jest.fn(async () => undefined),
}));

jest.mock('../../contexts/ConfirmContext', () => ({
    useConfirm: () => ({ confirm: mockConfirm }),
}));

jest.mock('../../hooks/useUserRole', () => ({
    useUserRole: () => mockRole,
}));

const mockedApi = apiRequest as jest.MockedFunction<typeof apiRequest>;
const mockedSupabase = supabase as unknown as { auth: { getUser: jest.Mock } };

jest.setTimeout(20000);

function withClient(node: React.ReactElement) {
    return render(<QueryClientProvider client={createTestQueryClient()}>{node}</QueryClientProvider>);
}

const upcoming = {
    id: 'b-1',
    // 10:00Z is 16:00 in Bishkek; 1 January 2099 is a Thursday.
    start_at: '2099-01-01T10:00:00Z',
    end_at: '2099-01-01T11:00:00Z',
    status: 'confirmed',
    viewer_role: 'client',
    biz_id: 'biz-1',
    branch_id: 'br-1',
    staff_id: 'st-1',
    service: { name_ru: 'Стрижка', duration_min: 60, price_from: 1000, price_to: 1500 },
    staff: { full_name: 'Айбек Асанов' },
    business: { name: 'Салон Ала-Тоо', slug: 'ala-too', phones: ['+996 555 000 111'] },
    branch: { name: 'Центр', address: 'Кыргызстан, Бишкек, улица Чуй, 1', lat: 42.87, lon: 74.59 },
};

function details(extra: Record<string, unknown> = {}) {
    mockedApi.mockImplementation(async () => ({ ok: true, data: { ...upcoming, ...extra } }) as never);
}

describe('booking details (§4.5)', () => {
    beforeEach(() => {
        mockConfirm.mockReset().mockResolvedValue(false);
        mockedApi.mockReset();
    });

    test('the visit on the page: status, date, time, service, duration · price', async () => {
        details();
        withClient(<BookingDetailsScreen />);

        const hero = await screen.findByTestId('booking-details-hero');
        expect(within(hero).getByText('Подтверждено')).toBeTruthy();
        expect(within(hero).getByText('Чт, 1 января')).toBeTruthy();
        expect(within(hero).getByText('16:00–17:00')).toBeTruthy();
        expect(within(hero).getByText('Стрижка')).toBeTruthy();
        expect(within(hero).getByText('60 мин · 1000–1500 сом')).toBeTruthy();
    });

    test('one price is one number, not «500–500»', async () => {
        details({ service: { ...upcoming.service, price_from: 500, price_to: 500 } });
        withClient(<BookingDetailsScreen />);
        expect(await screen.findByText('60 мин · 500 сом')).toBeTruthy();
    });

    test('quick tiles: directions, call and WhatsApp reach the existing links', async () => {
        const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
        details();
        withClient(<BookingDetailsScreen />);

        const quick = await screen.findByTestId('booking-details-quick');
        expect(within(quick).getByText('Маршрут')).toBeTruthy();
        expect(within(quick).getByText('Позвонить')).toBeTruthy();
        expect(within(quick).getByText('WhatsApp')).toBeTruthy();

        fireEvent.press(screen.getByLabelText('Позвонить'));
        await waitFor(() => expect(openURL).toHaveBeenCalledWith('tel:+996555000111'));
        fireEvent.press(screen.getByLabelText('Написать в WhatsApp'));
        await waitFor(() => expect(openURL).toHaveBeenCalledWith('https://wa.me/996555000111'));
        fireEvent.press(screen.getByTestId('booking-quick-directions'));
        await waitFor(() => expect(openURL).toHaveBeenCalledWith(expect.stringContaining('42.87%2C74.59')));
        openURL.mockRestore();
    });

    // docs/BUGS.md B-041: the WhatsApp number may differ, and it may be the only contact.
    test('WhatsApp has its own number; a salon with WhatsApp only has no «Позвонить»', async () => {
        const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
        details({ business: { ...upcoming.business, phones: [], whatsapp: '+996 700 222 333' } });
        withClient(<BookingDetailsScreen />);

        fireEvent.press(await screen.findByLabelText('Написать в WhatsApp'));
        await waitFor(() => expect(openURL).toHaveBeenCalledWith('https://wa.me/996700222333'));
        expect(screen.queryByLabelText('Позвонить')).toBeNull();
        openURL.mockRestore();
    });

    test('the track starts at «В ожидании»; the details are salon, master and branch (short address, tap → map)', async () => {
        const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
        details({ status: 'hold' });
        withClient(<BookingDetailsScreen />);

        const track = await screen.findByTestId('booking-details-track');
        expect(within(track).getByText('В ожидании')).toBeTruthy();
        expect(within(track).getByText('Подтверждено')).toBeTruthy();
        expect(within(track).getByText('Выполнено')).toBeTruthy();
        expect(screen.queryByText('Создано')).toBeNull();

        expect(screen.getByLabelText('Где: Салон Ала-Тоо')).toBeTruthy();
        expect(screen.getByLabelText('Мастер: Айбек Асанов')).toBeTruthy();
        expect(screen.getByText('АА', { includeHiddenElements: true })).toBeTruthy();
        const branch = screen.getByTestId('booking-details-branch');
        expect(within(branch).getByText('улица Чуй, 1')).toBeTruthy();
        fireEvent.press(branch);
        await waitFor(() => expect(openURL).toHaveBeenCalledWith(expect.stringContaining('42.87')));
        openURL.mockRestore();
    });

    test('a cancelled booking shows one line instead of the track, and a repeat', async () => {
        details({ status: 'cancelled' });
        withClient(<BookingDetailsScreen />);

        expect(await screen.findByTestId('booking-details-track-end')).toBeTruthy();
        expect(screen.getByText('Запись отменена')).toBeTruthy();
        expect(screen.queryByTestId('booking-details-track')).toBeNull();
        expect(screen.getByText('Повторить запись')).toBeTruthy();
        expect(screen.queryByText('Отменить запись')).toBeNull();
    });

    test('a no-show keeps the existing wording on one line', async () => {
        details({ status: 'no_show', start_at: '2020-01-01T10:00:00Z', end_at: '2020-01-01T11:00:00Z' });
        withClient(<BookingDetailsScreen />);

        expect(await screen.findByText('Клиент не пришёл')).toBeTruthy();
        expect(screen.queryByTestId('booking-details-track')).toBeNull();
    });

    test('manage: «Перенести запись» and «Отменить запись», the cancel asks with the salon-notified copy', async () => {
        details();
        withClient(<BookingDetailsScreen />);

        expect(await screen.findByTestId('booking-details-reschedule')).toBeTruthy();
        fireEvent.press(screen.getByTestId('booking-details-cancel'));
        await waitFor(() => expect(mockConfirm).toHaveBeenCalledWith({
            title: 'Отменить запись?',
            message: 'Заведение получит уведомление.',
            confirmLabel: 'Отменить запись',
            cancelLabel: 'Не отменять',
            variant: 'danger',
        }));
        // «Не отменять»: nothing is sent.
        expect(mockedApi).not.toHaveBeenCalledWith('/mobile/bookings/b-1', { method: 'POST' });
    });

    test('a visit still ahead goes to the calendar of the phone, as on the website', async () => {
        const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
        details();
        withClient(<BookingDetailsScreen />);

        fireEvent.press(await screen.findByText('Добавить в календарь'));
        await waitFor(() => expect(openURL).toHaveBeenCalledWith(expect.stringMatching(/\/api\/bookings\/b-1\/calendar$/)));
        openURL.mockRestore();
    });

    test('a completed visit: «Оставить отзыв» first, then «Повторить запись»; no manage buttons', async () => {
        details({ status: 'paid', start_at: '2020-01-01T10:00:00Z', end_at: '2020-01-01T11:00:00Z', can_review: true, review: null });
        withClient(<BookingDetailsScreen />);

        const manage = await screen.findByTestId('booking-details-manage');
        const labels = within(manage).getAllByRole('button').map((node) => node.props.accessibilityLabel);
        expect(labels).toEqual(['Оставить отзыв', 'Повторить запись']);
        expect(screen.queryByTestId('booking-details-reschedule')).toBeNull();
        expect(screen.queryByTestId('booking-details-cancel')).toBeNull();
    });
});

describe('«Мои записи» (§4.6)', () => {
    beforeEach(() => {
        mockedSupabase.auth.getUser.mockResolvedValue({
            data: { user: { id: 'user-1', email: 'client@example.com', phone: null } },
            error: null,
        });
        mockConfirm.mockReset().mockResolvedValue(false);
        mockedApi.mockReset();
        mockNavigate.mockReset();
    });

    function bookings(items: Record<string, unknown>[]) {
        mockedApi.mockImplementation(async (endpoint: string) => {
            if (String(endpoint).startsWith('/mobile/bookings')) {
                return { ok: true, data: items, page: { offset: 0, limit: 50, has_more: false, next_offset: null } } as never;
            }
            return { ok: true, data: [] } as never;
        });
    }

    const row = (id: string, extra: Record<string, unknown>) => ({
        id,
        start_at: '2099-12-02T14:00:00Z',
        end_at: '2099-12-02T14:30:00Z',
        status: 'confirmed',
        service: { name_ru: `Услуга ${id}` },
        staff: null,
        branch: null,
        business: { name: 'Low Fade', slug: 'low-fade' },
        ...extra,
    });

    test('the next visit: a date block, time, service, salon and the «В ожидании» pill', async () => {
        bookings([row('a', { status: 'hold' })]);
        withClient(<CabinetScreen />);

        const card = await screen.findByTestId('cabinet-next-visit', {}, { timeout: 5000 });
        expect(within(card).getByText('2')).toBeTruthy();
        expect(within(card).getByText('декабря')).toBeTruthy();
        expect(within(card).getByText(/20:00–20:30$/)).toBeTruthy();
        expect(within(card).getByText('Low Fade')).toBeTruthy();
        expect(within(card).getByText('В ожидании')).toBeTruthy();
        fireEvent.press(card);
        expect(mockNavigate).toHaveBeenCalledWith('BookingDetails', { id: 'a' });
    });

    test('upcoming rows hide the default «Подтверждено»; an empty tab has no count', async () => {
        bookings([row('a', {}), row('b', { start_at: '2099-12-03T14:00:00Z', end_at: '2099-12-03T14:30:00Z' })]);
        withClient(<CabinetScreen />);

        const rowA = await screen.findByTestId('cabinet-booking-a', {}, { timeout: 5000 });
        expect(within(rowA).getByText('дек.')).toBeTruthy();
        expect(within(rowA).getByText('20:00–20:30 · Low Fade')).toBeTruthy();
        expect(within(rowA).queryByText('Подтверждено')).toBeNull();
        const pastTab = screen.getByRole('tab', { name: 'История записей' });
        expect(within(pastTab).getByText('История')).toBeTruthy();
        expect(within(pastTab).queryByText('0')).toBeNull();
        expect(within(screen.getByRole('tab', { name: 'Предстоящие записи' })).getByText('2')).toBeTruthy();
    });

    test('past rows: «Отменено» shows, «Выполнено» does not; a completed visit offers «Повторить»', async () => {
        bookings([
            row('done', {
                start_at: '2020-01-01T10:00:00Z', end_at: '2020-01-01T11:00:00Z', status: 'paid',
                rebook: { action: 'slots', preset: { branch_id: 'br-1', staff_id: 'st-1', service_ids: ['sv-1'] } },
            }),
            row('off', { start_at: '2020-01-02T10:00:00Z', end_at: '2020-01-02T11:00:00Z', status: 'cancelled' }),
        ]);
        withClient(<CabinetScreen />);

        fireEvent.press(await screen.findByRole('tab', { name: 'История записей' }, { timeout: 5000 }));
        const done = await screen.findByTestId('cabinet-booking-done');
        expect(within(done).queryByText('Выполнено')).toBeNull();
        expect(within(screen.getByTestId('cabinet-booking-off')).getByText('Отменено')).toBeTruthy();
        fireEvent.press(within(done).getByText('Повторить'));
        expect(mockNavigate).toHaveBeenCalledWith('Booking', expect.objectContaining({ slug: 'low-fade', rebook: '1' }));
    });

    test('empty: «Записей пока нет» with «Открыть каталог» to Home', async () => {
        bookings([]);
        withClient(<CabinetScreen />);

        expect(await screen.findByText('Записей пока нет', {}, { timeout: 5000 })).toBeTruthy();
        fireEvent.press(screen.getByText('Открыть каталог'));
        expect(mockNavigate).toHaveBeenCalledWith('Main', { screen: 'Home' });
    });

    test('somebody with no workspace finds both applications here too; a master does not see them', async () => {
        mockRole = { isBusinessManager: false, isStaff: false, isSuperAdmin: false };
        bookings([]);
        const view = withClient(<CabinetScreen />);
        fireEvent.press(await screen.findByText('Стать сотрудником', {}, { timeout: 5000 }));
        expect(mockNavigate).toHaveBeenCalledWith('RoleApplication', { mode: 'staff' });
        fireEvent.press(screen.getByText('Подключить бизнес'));
        expect(mockNavigate).toHaveBeenCalledWith('BusinessApply');
        view.unmount();

        mockRole = { isBusinessManager: false, isStaff: true, isSuperAdmin: false };
        withClient(<CabinetScreen />);
        expect(await screen.findByText('Записей пока нет', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByText('Подключить бизнес')).toBeNull();
        mockRole = { isBusinessManager: false, isStaff: false, isSuperAdmin: false };
    });

    test('rowStatusVisible: the pill only for a non-default status of the tab', () => {
        expect(rowStatusVisible('confirmed', false)).toBe(false);
        expect(rowStatusVisible('hold', false)).toBe(true);
        expect(rowStatusVisible('paid', true)).toBe(false);
        expect(rowStatusVisible('cancelled', true)).toBe(true);
        expect(rowStatusVisible('no_show', true)).toBe(true);
    });
});

describe('Profile «Для бизнеса» (§4.6)', () => {
    beforeEach(() => mockNavigate.mockReset());

    test('a client sees the two applications in one group', () => {
        mockRole = { isBusinessManager: false, isStaff: false, isSuperAdmin: false };
        render(<CabinetWorkspacesBlock />);

        expect(screen.getByText('Для бизнеса')).toBeTruthy();
        expect(screen.queryByText('Работа')).toBeNull();
        fireEvent.press(screen.getByText('Подключить бизнес'));
        expect(mockNavigate).toHaveBeenCalledWith('BusinessApply');
        fireEvent.press(screen.getByText('Стать сотрудником'));
        expect(mockNavigate).toHaveBeenCalledWith('RoleApplication', { mode: 'staff' });
    });

    test('a master also gets «Работа», an owner «Бизнес»', () => {
        mockRole = { isBusinessManager: true, isStaff: true, isSuperAdmin: false };
        render(<CabinetWorkspacesBlock />);

        fireEvent.press(screen.getByText('Работа'));
        expect(mockNavigate).toHaveBeenCalledWith('Main', { screen: 'Staff' });
        fireEvent.press(screen.getByText('Бизнес'));
        expect(mockNavigate).toHaveBeenCalledWith('Main', { screen: 'Dashboard' });
    });
});

import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { apiRequest } from '../../../lib/api';
import { supabase } from '../../../lib/supabase';
import ManageBookingDetailsScreen from '../../../screens/manage/bookings/ManageBookingDetailsScreen';
import ManageBookingsScreen from '../../../screens/manage/bookings/ManageBookingsScreen';
import ManageNewBookingScreen from '../../../screens/manage/bookings/ManageNewBookingScreen';
import { resetCurrentBusiness } from '../../../screens/manage/currentBusiness';
import ManageCashReportScreen from '../../../screens/manage/finance/ManageCashReportScreen';
import ManageFinanceScreen from '../../../screens/manage/finance/ManageFinanceScreen';
import ManageOverviewScreen from '../../../screens/manage/overview/ManageOverviewScreen';
import ManageRoleApplicationsScreen from '../../../screens/manage/roleApplications/ManageRoleApplicationsScreen';
import ManageVisitPackagesScreen from '../../../screens/manage/visitPackages/ManageVisitPackagesScreen';
import { ALL_LAUNCH_STEPS, launchChecklistFixture } from '../../launchChecklistFixture';
import { createTestQueryClient } from '../../testQueryClient';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../lib/webLinks', () => ({ openWebAsCurrentUser: jest.fn(async () => undefined) }));

const mockNavigate = jest.fn();
const mockParams = { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek', bookingId: 'b-12345678' };
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn() }),
    useFocusEffect: (effect: () => void) => jest.requireActual<typeof import('react')>('react').useEffect(effect, [effect]),
    useRoute: () => ({ params: mockParams }),
}));
const mockConfirm = jest.fn();
const mockShowToast = jest.fn();
jest.mock('../../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: mockConfirm }) }));
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const rpc = supabase.rpc as jest.Mock;

type Handler = (endpoint: string, options?: RequestInit) => unknown;
function mockApi(handler: Handler) {
    api.mockImplementation(async (endpoint: string, options?: RequestInit) => {
        if (endpoint === '/me/current-business') return { ok: true };
        return handler(endpoint, options);
    });
}

const renderScreen = (Screen: React.ComponentType) => render(
    <QueryClientProvider client={createTestQueryClient()}>
        <Screen />
    </QueryClientProvider>,
);

jest.setTimeout(20000);

let afterTest: (() => void) | null = null;
afterEach(() => {
    afterTest?.();
    afterTest = null;
});

beforeEach(() => {
    jest.clearAllMocks();
    resetCurrentBusiness();
    mockConfirm.mockResolvedValue(true);
});

describe('business management screens', () => {
    test('the overview makes the business current, shows today\'s numbers and opens the bookings', async () => {
        mockApi((endpoint) => endpoint === '/api/dashboard/overview' ? {
            ok: true,
            data: {
                staffApplications: { pending: 0 }, bizName: 'Low Fade', bizCity: 'Бишкек', formattedDate: '2026-11-26T06:00:00Z',
                timezone: 'Asia/Bishkek', bookingsToday: 4, staffActive: 3, servicesActive: 6, branchesCount: 1, needOnboarding: false,
                launchChecklist: launchChecklistFixture(ALL_LAUNCH_STEPS), canAddSelfAsStaff: false,
                ratingScore: 72.5, ratingConfigScope: 'biz', workIndexOpen: true,
                ratingWeights: { reviews: 40, productivity: 30, loyalty: 20, discipline: 10, windowDays: 30 },
            },
        } : { ok: true });
        renderScreen(ManageOverviewScreen);

        expect(await screen.findByText('Сегодня есть записи')).toBeTruthy();
        expect(api).toHaveBeenCalledWith('/me/current-business', expect.objectContaining({ method: 'POST', body: JSON.stringify({ bizId: 'biz-1' }) }));
        expect(screen.getByLabelText('Текущий балл 72.5 / 100')).toBeTruthy();
        fireEvent.press(screen.getByTestId('overview-metric-bookingsToday'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageBookings', { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' });
    });

    test('the overview: the work index is team-only, «Пока нет данных» without a score, the masters in the Kelchi ranking', async () => {
        mockApi((endpoint) => {
            if (endpoint === '/api/dashboard/overview') {
                return {
                    ok: true,
                    data: {
                        staffApplications: { pending: 0 }, bizName: 'Low Fade', bizCity: 'Ош', formattedDate: '2026-11-26T06:00:00Z',
                        timezone: 'Asia/Bishkek', bookingsToday: 0, staffActive: 3, servicesActive: 6, branchesCount: 1, needOnboarding: false,
                        launchChecklist: launchChecklistFixture(ALL_LAUNCH_STEPS), canAddSelfAsStaff: false,
                        ratingScore: null, ratingConfigScope: 'global',
                        reviewRequests: { asked: 12, answered: 5, days: 30 }, workIndexOpen: true,
                        ratingWeights: { reviews: 40, productivity: 30, loyalty: 20, discipline: 10, windowDays: 30 },
                    },
                };
            }
            if (endpoint === '/dashboard/rankings') {
                return {
                    ok: true,
                    data: {
                        optedOut: false, consenting: 2, total: 3, rankingsOpen: true,
                        places: [
                            { staff_id: 'st-1', full_name: 'Айгуль', period_kind: 'month', period_start: '2026-11-01', city: 'osh', specialty: 'barber', place: 2, score: 4.7, reviews_count: 9 },
                            // A specialty of a newer server is dropped.
                            { staff_id: 'st-2', full_name: 'Бакыт', period_kind: 'month', period_start: '2026-11-01', city: 'osh', specialty: 'astronaut', place: 1, score: 4.9, reviews_count: 9 },
                        ],
                    },
                };
            }
            return { ok: true };
        });
        renderScreen(ManageOverviewScreen);

        expect(await screen.findByText('Айгуль: 2 место · Барбер · Ош · ноябрь 2026')).toBeTruthy();
        expect(screen.queryByText(/Бакыт/)).toBeNull();
        expect(screen.getByText('Согласились участвовать: 2 из 3')).toBeTruthy();
        expect(screen.getByText('Пока нет данных')).toBeTruthy();
        // Review requests of 30 days (docs/REVIEW_REQUESTS.md), as the website's cabinet home.
        expect(screen.getByText('Отзывы клиентов. За 30 дней: попросили 12, ответили 5')).toBeTruthy();
        expect(screen.getByTestId('rating-index-caption').props.children).toBe('Индекс работы, видит только команда');
        fireEvent.press(screen.getByText('Открыть рейтинг'));
        expect(mockNavigate).toHaveBeenCalledWith('TopMasters');
    });

    test('the overview hides «Индекс работы» and the ranking card until the city opens (audit P2)', async () => {
        for (const flags of [{ workIndexOpen: false, rankingsOpen: false }, {}]) {
            mockApi((endpoint) => {
                if (endpoint === '/api/dashboard/overview') {
                    return {
                        ok: true,
                        data: {
                            staffApplications: { pending: 0 }, bizName: 'Low Fade', bizCity: 'Ош', formattedDate: '2026-11-26T06:00:00Z',
                            timezone: 'Asia/Bishkek', bookingsToday: 4, staffActive: 3, servicesActive: 6, branchesCount: 1, needOnboarding: false,
                            launchChecklist: launchChecklistFixture(ALL_LAUNCH_STEPS), canAddSelfAsStaff: false,
                            ratingScore: 72.5, ratingConfigScope: 'biz',
                            ratingWeights: { reviews: 40, productivity: 30, loyalty: 20, discipline: 10, windowDays: 30 },
                            ...('workIndexOpen' in flags ? { workIndexOpen: flags.workIndexOpen } : {}),
                        },
                    };
                }
                if (endpoint === '/dashboard/rankings') {
                    return { ok: true, data: { optedOut: false, consenting: 2, total: 3, places: [],
                        ...('rankingsOpen' in flags ? { rankingsOpen: flags.rankingsOpen } : {}) } };
                }
                return { ok: true };
            });
            const { unmount } = renderScreen(ManageOverviewScreen);
            expect(await screen.findByText('Сегодня есть записи')).toBeTruthy();
            await waitFor(() => expect(api).toHaveBeenCalledWith('/dashboard/rankings', undefined));
            expect(screen.queryByTestId('overview-rating')).toBeNull();
            expect(screen.queryByLabelText('Текущий балл 72.5 / 100')).toBeNull();
            expect(screen.queryByTestId('owner-rankings')).toBeNull();
            expect(screen.queryByText('Открыть рейтинг')).toBeNull();
            unmount();
        }
    });

    test('a failed overview read is an error with retry, never zeros', async () => {
        mockApi(() => { throw Object.assign(new Error('boom'), { status: 500 }); });
        renderScreen(ManageOverviewScreen);
        expect(await screen.findByText('Не удалось загрузить показатели кабинета')).toBeTruthy();
    });

    test('finance shows the server totals and opens a master\'s stats', async () => {
        mockApi((endpoint) => endpoint.startsWith('/api/dashboard/finance/all') ? {
            ok: true,
            data: {
                dateFrom: '2026-11-26',
                branches: [],
                totalStats: { totalAmount: 10000, totalMaster: 4000, totalSalon: 8000, totalConsumables: 2000, totalLateMinutes: 0, totalShifts: 1, totalOpenShifts: 1, totalClosedShifts: 0 },
                staffStats: [{ staffId: 'st-1', staffName: 'Азамат', isActive: true, shiftsCount: 1, openShiftsCount: 1, closedShiftsCount: 0, totalAmount: 10000, totalMaster: 4000, totalSalon: 6000, totalConsumables: 0, totalLateMinutes: 0 }],
            },
        } : { ok: true });
        renderScreen(ManageFinanceScreen);

        expect(await screen.findByText('Азамат')).toBeTruthy();
        expect(api).toHaveBeenCalledWith('/api/dashboard/finance/all?period=day');
        expect(screen.getAllByText('10\u00a0000 сом').length).toBeGreaterThan(0);
        // Turnover is services only; the shares are percents of it, consumables are on top.
        expect(screen.getAllByText('Выручка салона').length).toBeGreaterThan(0);
        expect(screen.getByText('40% от выручки')).toBeTruthy();
        // The salon figure includes consumables: its percent leaves them out, so 40% + 60% = 100%, not 120%.
        expect(screen.getByText('6 000 сом (60%) + расходники 2 000 сом')).toBeTruthy();
        expect(screen.queryByText('80% от выручки')).toBeNull();
        fireEvent.press(screen.getByTestId('finance-staff-st-1'));
        // One screen for a master's stats (the staff section's), on the period shown here.
        expect(mockNavigate).toHaveBeenCalledWith('ManageStaffFinanceStats', expect.objectContaining({ staffId: 'st-1', bizId: 'biz-1', period: 'day', date: null }));
    });

    test('finance totals count closed shifts; open shifts come apart as preliminary with tips and the salon top-up', async () => {
        const preliminary = { shifts: 1, totalAmount: 500, totalMaster: 900, totalSalon: -400, totalConsumables: 0, totalTips: 100, totalTopup: 600 };
        mockApi((endpoint) => endpoint.startsWith('/api/dashboard/finance/all') ? {
            ok: true,
            data: {
                dateFrom: '2026-11-26',
                branches: [],
                totalStats: { totalAmount: 10000, totalMaster: 6000, totalSalon: 4000, totalConsumables: 0, totalLateMinutes: 0, totalShifts: 2, totalOpenShifts: 1, totalClosedShifts: 1,
                    totalTips: 300, totalTopup: 0, preliminary },
                preliminary,
                staffStats: [{ staffId: 'st-1', staffName: 'Азамат', isActive: true, shiftsCount: 2, openShiftsCount: 1, closedShiftsCount: 1, totalAmount: 10000, totalMaster: 6000, totalSalon: 4000,
                    totalConsumables: 0, totalLateMinutes: 0, totalTips: 300, totalTopup: 0, preliminary }],
            },
        } : { ok: true });
        renderScreen(ManageFinanceScreen);

        expect(await screen.findByText('Открытые смены (предварительно)')).toBeTruthy();
        expect(screen.getByText('Открытых смен: 1')).toBeTruthy();
        // A negative salon share is shown as is.
        expect(screen.getByText('−400 сом')).toBeTruthy();
        expect(screen.getByText(/Доплата мастерам до гарантированного минимума: 600 сом/)).toBeTruthy();
        expect(screen.getByText('Чаевые')).toBeTruthy();
        expect(screen.getByText('300 сом')).toBeTruthy();
        expect(screen.getByText(/Предварительно: 500 сом/)).toBeTruthy();
        fireEvent.press(screen.getByTestId('finance-cash-report'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageCashReport', { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' });
    });

    test('daily cash per branch: payment split, tips apart, cash expected, open shifts preliminary, CSV on the website', async () => {
        const branch = (overrides: Record<string, unknown>) => ({
            branchId: 'br-1', branchName: 'Центр', cash: 3000, card: 1000, transfer: 500, nonCash: 1500, packageAmount: 0, packageVisits: 0,
            tips: 400, cashPayouts: 0, expectedCash: 3000, linesCount: 6, shiftsCount: 2, openShifts: 1, ...overrides,
        });
        mockApi((endpoint) => endpoint.startsWith('/api/dashboard/finance/cash-report') ? {
            ok: true,
            data: { date: '2026-12-06', branches: [branch({}), branch({ branchId: 'br-2', branchName: 'Пустой', linesCount: 0, cash: 0, nonCash: 0, tips: 0, expectedCash: 0, openShifts: 0 })] },
        } : { ok: true });
        renderScreen(ManageCashReportScreen);

        expect(await screen.findByText('Центр')).toBeTruthy();
        expect(api).toHaveBeenCalledWith('/api/dashboard/finance/cash-report');
        // A branch without lines is left out.
        expect(screen.queryByText('Пустой')).toBeNull();
        expect(screen.getByText('Безналичные (карта и перевод)')).toBeTruthy();
        expect(screen.getByText('1 500 сом')).toBeTruthy();
        expect(screen.getByText('Ожидается в кассе')).toBeTruthy();
        expect(screen.getAllByText('3 000 сом').length).toBe(2);
        expect(screen.getByText('Открытых смен: 1 — суммы предварительные')).toBeTruthy();
        // An older answer without tipsCash/tipsNonCash: the total, with no claim about the register.
        expect(screen.getByText('Чаевые мастерам: 400 сом')).toBeTruthy();
        expect(screen.getByTestId('cash-report-export-hint')).toBeTruthy();
    });

    test('daily cash without lines offers the previous day; a failure is an error with retry', async () => {
        mockApi((endpoint) => endpoint.startsWith('/api/dashboard/finance/cash-report')
            ? { ok: true, data: { date: '2026-12-06', branches: [] } }
            : { ok: true });
        renderScreen(ManageCashReportScreen);
        fireEvent.press(await screen.findByText('Предыдущий день'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/dashboard/finance/cash-report?date=2026-12-05'));

        mockApi(() => { throw Object.assign(new Error('boom'), { status: 500 }); });
        fireEvent.press(await screen.findByText('Предыдущий день'));
        expect(await screen.findByText('Не удалось загрузить кассу за день')).toBeTruthy();
    });

    test('staff applications: approve into a branch with the website body', async () => {
        const application = {
            id: 'app-1', applicant_user_id: 'u-1', requested_role: 'staff', status: 'pending', applicant_name: 'Нурлан',
            applicant_email: 'n@example.com', applicant_phone: null, message: 'Хочу работать', created_at: '2026-11-20T06:00:00Z',
            reviewed_at: null, review_note: null, prior_submission_count: 0, risk_flags: [], active_block_id: null,
        };
        mockApi((endpoint, options) => {
            if (endpoint === '/dashboard/api/role-applications') {
                return { ok: true, items: [application], branches: [{ id: 'br-1', name: 'Центр', address: 'Чуй 1', is_active: true }] };
            }
            if (endpoint.endsWith('/status')) return { ok: true, body: options?.body };
            return { ok: true };
        });
        renderScreen(ManageRoleApplicationsScreen);

        fireEvent.press(await screen.findByText('Настроить и принять'));
        fireEvent.press(screen.getByText('Принять сотрудника'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/dashboard/api/role-applications/app-1/status', expect.objectContaining({ method: 'POST' })));
        const call = api.mock.calls.find(([endpoint]) => endpoint.endsWith('/status'));
        expect(JSON.parse(String(call?.[1]?.body))).toEqual({ action: 'approve', branch_id: 'br-1', is_active: true });
        expect(await screen.findByText(/^Сотрудник принят и получил рабочий кабинет\. Настройте рабочий график/)).toBeTruthy();
    });

    test('visit packages: list the types and deactivate after confirmation', async () => {
        mockApi((endpoint) => {
            if (endpoint === '/api/dashboard/visit-package-plans') {
                return { ok: true, data: { plans: [{ id: 'p-1', name_ru: '5 визитов', name_ky: null, name_en: null, visit_count: 5, validity_days: 30, discount_type: 'percent', discount_value: '10', service_id: null, branch_ids: null, is_active: true }] } };
            }
            return { ok: true };
        });
        renderScreen(ManageVisitPackagesScreen);

        expect(await screen.findByText('5 визитов')).toBeTruthy();
        expect(screen.getByText('Клубная карта · 10%')).toBeTruthy();
        fireEvent.press(screen.getByLabelText('Деактивировать: 5 визитов'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/dashboard/visit-package-plans/p-1', expect.objectContaining({
            method: 'PATCH', body: JSON.stringify({ is_active: false }),
        })));
        expect(mockConfirm).toHaveBeenCalled();
    });

    const soldRow = (patch: Record<string, unknown>) => ({
        id: 'pkg-1', client_id: 'c-1', client_name: 'Айпери', plan_id: 'p-1', remaining_visits: 3, valid_until: '2026-12-31',
        purchased_at: '2026-12-01T06:00:00Z', plan_name_ru: '5 визитов', plan_name_ky: null, plan_name_en: null, plan_visit_count: 10,
        ...patch,
    });

    test('sold packages: a deleted client without a name does not crash the list; visits of the count sold (MOBILE H2, M5)', async () => {
        mockApi((endpoint) => {
            if (endpoint.startsWith('/api/dashboard/visit-packages')) {
                return { ok: true, data: { packages: [
                    // An older server: no status, no visits_total, no refund preview.
                    soldRow({ id: 'pkg-old', client_id: null, client_name: null }),
                    soldRow({
                        id: 'pkg-new', client_name: null, visits_total: 5, kind: 'prepaid', sale_price: '3000', payment_method: 'cash',
                        branch_name: 'Центр', sold_by_name: 'Азамат', status: 'active', refund_preview: 1800,
                    }),
                    soldRow({
                        id: 'pkg-cancelled', visits_total: 5, kind: 'prepaid', sale_price: 3000, payment_method: 'card', status: 'cancelled',
                        refund_preview: null, cancel_reason: 'Ошибка продажи', refund_amount: 3000, cancelled_by_name: 'Owner',
                    }),
                ] } };
            }
            if (endpoint === '/api/dashboard/branches/list') return { ok: true, data: [] };
            return { ok: true, data: { plans: [] } };
        });
        renderScreen(ManageVisitPackagesScreen);
        fireEvent.press(await screen.findByText('Проданные пакеты'));

        expect(await screen.findByText('Клиент удалён')).toBeTruthy();
        expect(screen.getByText('Клиент без имени')).toBeTruthy();
        expect(screen.getByText('3 / 10')).toBeTruthy();
        expect(screen.getAllByText('3 / 5')).toHaveLength(2);
        expect(screen.getByText(/Предоплата · 3\s000 сом · Наличные/)).toBeTruthy();
        expect(screen.getByText(/Филиал: Центр · Продал: Азамат/)).toBeTruthy();
        expect(screen.getAllByText(/Действует до: 31\.12\.2026/)).toHaveLength(3);
        expect(screen.getByText(/Отменён: Ошибка продажи, возврат 3\s000 сом \(Owner\)/)).toBeTruthy();
        expect(screen.getByTestId('sold-status-pkg-new')).toBeTruthy();
        // A cancel is offered only when the server prices it and the package is not cancelled.
        expect(screen.getByTestId('sold-cancel-pkg-new')).toBeTruthy();
        expect(screen.queryByTestId('sold-cancel-pkg-old')).toBeNull();
        expect(screen.queryByTestId('sold-cancel-pkg-cancelled')).toBeNull();
    });

    test('sold packages: cancel shows the refund and method first, needs a reason, and asks again when the refund changed (D2)', async () => {
        let cancels = 0;
        const bodies: Record<string, unknown>[] = [];
        mockApi((endpoint, options) => {
            if (endpoint === '/api/dashboard/visit-packages/pkg-new/cancel') {
                cancels += 1;
                bodies.push(JSON.parse(String(options?.body)));
                if (cancels === 1) {
                    throw Object.assign(new Error('Сумма возврата изменилась'), {
                        status: 409,
                        details: { ok: false, error: 'conflict', message: 'Сумма возврата изменилась', details: { code: 'PACKAGE_REFUND_CHANGED', refund: 1200 } },
                    });
                }
                return { ok: true, data: { package_id: 'pkg-new', status: 'cancelled', refund_amount: 1200, refund_method: 'cash', already_cancelled: false } };
            }
            if (endpoint.startsWith('/api/dashboard/visit-packages')) {
                return { ok: true, data: { packages: [soldRow({
                    id: 'pkg-new', visits_total: 5, kind: 'prepaid', sale_price: 3000, payment_method: 'cash', status: 'active', refund_preview: 1800,
                })] } };
            }
            if (endpoint === '/api/dashboard/branches/list') return { ok: true, data: [] };
            return { ok: true, data: { plans: [] } };
        });
        renderScreen(ManageVisitPackagesScreen);
        fireEvent.press(await screen.findByText('Проданные пакеты'));
        fireEvent.press(await screen.findByTestId('sold-cancel-pkg-new'));

        expect(screen.getByTestId('cancel-package-refund').props.children).toBe('Вернуть клиенту: 1\u00a0800 сом, Наличные');
        fireEvent.press(screen.getByTestId('cancel-package-confirm'));
        expect(await screen.findAllByText('Укажите причину отмены — не короче 3 символов.')).toBeTruthy();
        expect(cancels).toBe(0);

        fireEvent.changeText(screen.getByTestId('cancel-package-reason'), 'Ошибка продажи');
        fireEvent.press(screen.getByTestId('cancel-package-confirm'));
        expect(await screen.findByText('Сумма возврата изменилась: 1\u00a0200 сом. Проверьте и подтвердите ещё раз.')).toBeTruthy();
        expect(screen.getByTestId('cancel-package-refund').props.children).toBe('Вернуть клиенту: 1\u00a0200 сом, Наличные');

        fireEvent.press(screen.getByTestId('cancel-package-confirm'));
        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Пакет отменён, вернуть клиенту 1\u00a0200 сом', 'success'));
        expect(bodies[0]).toMatchObject({ reason: 'Ошибка продажи', expected_refund: 1800 });
        expect(bodies[1]).toMatchObject({ reason: 'Ошибка продажи', expected_refund: 1200 });
        // A refusal starts a new attempt with a new request id.
        expect(typeof bodies[0].request_id).toBe('string');
    });

    test('bookings list: the RPC page with filters, and a confirmed action', async () => {
        mockApi(() => ({ ok: true }));
        rpc.mockResolvedValue({
            data: { total: 1, rows: [{
                id: 'b-12345678', status: 'hold', start_at: '2030-01-01T05:00:00Z', end_at: '2030-01-01T05:30:00Z', branch_id: null,
                staff_id: 's-1', client_id: null, client_name: 'Айбек', client_phone: null, service: { name_ru: 'Стрижка', name_ky: null, name_en: null },
                staff_name: 'Азамат', booking_services: [],
            }] },
            error: null,
        });
        renderScreen(ManageBookingsScreen);

        fireEvent.press(await screen.findByText('Список'));
        expect(await screen.findByText('Стрижка')).toBeTruthy();
        expect(rpc).toHaveBeenCalledWith('dashboard_bookings_page', { p_biz_id: 'biz-1', p_status: 'notCancelled', p_limit: 30, p_offset: 0 });
        fireEvent.press(screen.getByText('Только ожидающие и подтверждённые'));
        await waitFor(() => expect(rpc).toHaveBeenCalledWith('dashboard_bookings_page', expect.objectContaining({ p_status: 'holdConfirmed' })));

        fireEvent.press(screen.getByText('Подтвердить'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/bookings/b-12345678/confirm', { method: 'POST' }));
        expect(mockShowToast).toHaveBeenCalledWith('Запись подтверждена', 'success');

        // A row opens the business card of the booking, not the client's details.
        fireEvent.press(screen.getByText('Стрижка'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageBookingDetails', { bizId: 'biz-1', tz: 'Asia/Bishkek', bookingId: 'b-12345678' });
    });

    test('business booking card: the visit, the client as in the list, and the manager actions', async () => {
        mockApi((endpoint: string) => endpoint.endsWith('/history') ? { ok: true, data: { created_at: '2029-12-30T05:00:00Z', events: [
            { id: 'e-1', at: '2029-12-31T05:00:00Z', kind: 'cancelled', actor_role: 'manager', actor_name: 'Айгуль', via: 'cabinet', reason_code: 'mistake', reason_text: null },
            { id: 'e-2', at: '2029-12-31T06:00:00Z', kind: 'restored', actor_role: 'owner', actor_name: null, via: 'cabinet', reason_code: null, reason_text: null },
        ] } } : { ok: true });
        rpc.mockResolvedValue({
            data: { total: 1, rows: [{
                id: 'b-12345678', status: 'hold', start_at: '2030-01-01T05:00:00Z', end_at: '2030-01-01T05:30:00Z', branch_id: null,
                staff_id: 's-1', client_id: null, client_name: null, client_phone: null, service: { name_ru: 'Стрижка', name_ky: null, name_en: null },
                staff_name: 'Азамат', booking_services: [],
            }] },
            error: null,
        });
        renderScreen(ManageBookingDetailsScreen);

        expect(await screen.findByText('Стрижка')).toBeTruthy();
        expect(rpc).toHaveBeenCalledWith('dashboard_bookings_page', expect.objectContaining({ p_search: 'b-12345678', p_status: 'any' }));
        // The same words as the list for a booking made at the desk.
        expect(screen.getByText('Клиент у стойки')).toBeTruthy();
        expect(screen.queryByText(/Вы видите запись как сотрудник/)).toBeNull();
        expect(screen.getByTestId('manage-booking-action-confirm')).toBeTruthy();
        expect(screen.getByTestId('manage-booking-action-cancel')).toBeTruthy();
        expect(screen.queryByTestId('manage-booking-action-attended')).toBeNull();

        fireEvent.press(screen.getByTestId('manage-booking-action-cancel'));
        // «Другое» needs words the client can read.
        fireEvent.press(await screen.findByTestId('cancel-reason-other'));
        fireEvent.changeText(screen.getByTestId('cancel-reason-text'), 'нет');
        fireEvent.press(screen.getByTestId('cancel-reason-submit'));
        expect(api).not.toHaveBeenCalledWith('/api/bookings/b-12345678/cancel', expect.anything());
        fireEvent.changeText(screen.getByTestId('cancel-reason-text'), 'Отключили воду');
        fireEvent.press(screen.getByTestId('cancel-reason-submit'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/bookings/b-12345678/cancel', expect.objectContaining({
            method: 'POST', body: JSON.stringify({ reason_code: 'other', reason_text: 'Отключили воду' }),
        })));
        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Запись отменена', 'success'));

        // The history tells who and why, the oldest first.
        expect(screen.getByText('История записи')).toBeTruthy();
        // An event written before the role manager was retired reads as the administrator.
        expect(screen.getByText('Айгуль, администратор · Записали по ошибке')).toBeTruthy();
        expect(screen.getByText('владелец')).toBeTruthy();
    });

    test('the price of the visit and the wish of the client: in the list and in the card, and nothing where there is none', async () => {
        mockApi(() => ({ ok: true }));
        const row = (id: string, extra: object) => ({
            id, status: 'confirmed', start_at: '2030-01-01T05:00:00Z', end_at: '2030-01-01T05:30:00Z', branch_id: null, staff_id: 's-1', client_id: null, client_name: 'Айбек', client_phone: null,
            service: { name_ru: 'Стрижка', name_ky: null, name_en: null }, staff_name: 'Азамат', booking_services: [], ...extra,
        });
        const noted = row('b-12345678', { price_from: 700, price_to: 1200, client_note: 'Длинные волосы' });
        rpc.mockResolvedValue({ data: { total: 2, rows: [noted, row('b-2', {})] }, error: null });
        const list = renderScreen(ManageBookingsScreen);
        fireEvent.press(await screen.findByText('Список'));
        expect((await screen.findByTestId('bookings-price-b-12345678')).props.children).toBe('700–1200 сом');
        expect(within(screen.getByTestId('bookings-row-b-12345678')).getByText('Пожелание клиента: Длинные волосы')).toBeTruthy();
        expect(screen.queryByTestId('bookings-price-b-2')).toBeNull();
        expect(screen.queryByTestId('bookings-note-b-2')).toBeNull();
        list.unmount();
        rpc.mockResolvedValue({ data: { total: 1, rows: [noted] }, error: null });
        renderScreen(ManageBookingDetailsScreen);
        expect(await screen.findByLabelText('Стоимость: 700–1200 сом')).toBeTruthy();
        expect(screen.getByLabelText('Пожелание клиента: Длинные волосы')).toBeTruthy();
    });

    test('a visit from the live queue: the label in the list, on the calendar and in the card, and no «Перенести»', async () => {
        mockApi(() => ({ ok: true }));
        const from = supabase.from as jest.Mock;
        const defaultFrom = from.getMockImplementation();
        afterTest = () => from.mockImplementation(defaultFrom);
        from.mockImplementation(() => {
            const chain: Record<string, unknown> = {};
            const rows = { data: [{ id: 's-1', full_name: 'Азамат', branch_id: 'br-1', is_active: true }], error: null };
            for (const name of ['select', 'eq', 'order', 'in', 'neq']) chain[name] = jest.fn(() => chain);
            chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(rows).then(resolve);
            return chain;
        });
        rpc.mockResolvedValue({
            data: { total: 1, rows: [{
                id: 'b-12345678', status: 'confirmed', start_at: '2030-01-01T05:00:00Z', end_at: '2030-01-01T05:30:00Z', branch_id: 'br-1',
                staff_id: 's-1', client_id: null, client_name: 'Айбек', client_phone: null, service: { name_ru: 'Стрижка', name_ky: null, name_en: null },
                staff_name: 'Азамат', booking_services: [], walk_in: true,
            }] },
            error: null,
        });
        const list = renderScreen(ManageBookingsScreen);
        expect(await screen.findByText(/Айбек · Живая очередь$/)).toBeTruthy();
        fireEvent.press(screen.getByText('Список'));
        expect((await screen.findByTestId('bookings-walk-in-b-12345678')).props.children).toBe('Живая очередь');
        expect(screen.queryByTestId('booking-row-move')).toBeNull();
        list.unmount();
        renderScreen(ManageBookingDetailsScreen);
        expect((await screen.findByTestId('manage-booking-walk-in')).props.children).toBe('Живая очередь');
        expect(screen.queryByText('Перенести')).toBeNull();
    });

    test('business booking card: a final booking has no actions; an account client without a name reads as in the list', async () => {
        mockApi(() => ({ ok: true }));
        rpc.mockResolvedValue({
            data: { total: 1, rows: [{
                id: 'b-12345678', status: 'paid', start_at: '2020-01-01T05:00:00Z', end_at: '2020-01-01T05:30:00Z', branch_id: null,
                staff_id: 's-1', client_id: 'u-1', client_name: null, client_phone: null, service: { name_ru: 'Стрижка', name_ky: null, name_en: null },
                staff_name: 'Азамат', booking_services: [],
            }] },
            error: null,
        });
        renderScreen(ManageBookingDetailsScreen);
        expect(await screen.findByTestId('manage-booking-final')).toBeTruthy();
        expect(screen.getByLabelText('Клиент: Клиент')).toBeTruthy();
    });

    test('business booking card: a finished visit is corrected for a day, then it is final', async () => {
        const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
        mockApi(() => ({ ok: true, data: { booking_id: 'b-12345678', status: 'no_show', applied: false, already: false, until: null, money: 'none', benefit: null, line: null, sum: null, shift: null } }));
        const finished = (until: string) => rpc.mockResolvedValue({
            data: { total: 1, rows: [{
                id: 'b-12345678', status: 'paid', start_at: inHours(-3), end_at: inHours(-2), branch_id: null,
                staff_id: 's-1', client_id: 'u-1', client_name: 'Айбек', client_phone: null, service: { name_ru: 'Стрижка', name_ky: null, name_en: null },
                staff_name: 'Азамат', booking_services: [], correctable_until: until,
            }] },
            error: null,
        });
        finished(inHours(20));
        const { unmount } = renderScreen(ManageBookingDetailsScreen);
        fireEvent.press(await screen.findByTestId('manage-booking-correct'));
        expect(screen.getByText(/^Можно до /)).toBeTruthy();
        expect(screen.queryByTestId('manage-booking-final')).toBeNull();
        expect(await screen.findByText('Исправить на «Не пришёл»?')).toBeTruthy();
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/bookings/b-12345678/correct-status', expect.objectContaining({ body: JSON.stringify({ attended: false }) })));
        unmount();
        finished(inHours(-1));
        renderScreen(ManageBookingDetailsScreen);
        expect(await screen.findByTestId('manage-booking-final')).toBeTruthy();
        expect(screen.queryByTestId('manage-booking-correct')).toBeNull();
    });

    test('day calendar rows name the service and the client, never the id', async () => {
        mockApi(() => ({ ok: true }));
        const from = supabase.from as jest.Mock;
        const defaultFrom = from.getMockImplementation();
        afterTest = () => from.mockImplementation(defaultFrom);
        from.mockImplementation(() => {
            const chain: Record<string, unknown> = {};
            const rows = { data: [{ id: 's-1', full_name: 'Азамат', branch_id: 'br-1', is_active: true }], error: null };
            for (const name of ['select', 'eq', 'order', 'in', 'neq']) chain[name] = jest.fn(() => chain);
            chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(rows).then(resolve);
            return chain;
        });
        rpc.mockResolvedValue({
            data: { total: 1, rows: [{
                id: 'dcda5923-0000-4000-8000-000000000001', status: 'confirmed', start_at: '2030-01-01T05:00:00Z', end_at: '2030-01-01T05:30:00Z',
                branch_id: 'br-1', staff_id: 's-1', client_id: null, client_name: null, client_phone: null,
                service: { name_ru: 'Стрижка', name_ky: null, name_en: null }, staff_name: 'Азамат', booking_services: [],
            }] },
            error: null,
        });
        renderScreen(ManageBookingsScreen);
        expect(await screen.findByText('Стрижка')).toBeTruthy();
        expect(screen.getByText(/Клиент у стойки/)).toBeTruthy();
        expect(screen.queryByText('#dcda5923')).toBeNull();
    });

    test('a branch without masters says so, not that the salon has none', async () => {
        mockApi(() => ({ ok: true }));
        const from = supabase.from as jest.Mock;
        const defaultFrom = from.getMockImplementation();
        afterTest = () => from.mockImplementation(defaultFrom);
        from.mockImplementation((table: string) => {
            const chain: Record<string, unknown> = {};
            const tables: Record<string, unknown[]> = {
                staff: [{ id: 's-1', full_name: 'Азамат', branch_id: 'br-1', is_active: true }],
                branches: [{ id: 'br-1', name: 'Центр', is_active: true }, { id: 'br-2', name: 'Юг', is_active: true }],
            };
            const rows = { data: tables[table] ?? [], error: null };
            for (const name of ['select', 'eq', 'order', 'in', 'neq']) chain[name] = jest.fn(() => chain);
            chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(rows).then(resolve);
            return chain;
        });
        rpc.mockResolvedValue({ data: { total: 0, rows: [] }, error: null });
        renderScreen(ManageBookingsScreen);
        expect(await screen.findByText('Азамат')).toBeTruthy();
        fireEvent.press(screen.getByTestId('calendar-branch-br-2'));
        expect(await screen.findByText('В этом филиале нет мастеров')).toBeTruthy();
        expect(screen.getByText('Выберите другой филиал или добавьте сюда мастера.')).toBeTruthy();
        expect(screen.queryByText('Мастеров пока нет')).toBeNull();
    });

    test('a new business: the empty day offers to add a master, «Новая запись» the launch steps instead of a form', async () => {
        mockApi(() => ({ ok: true }));
        rpc.mockResolvedValue({ data: { total: 0, rows: [] }, error: null });
        const day = renderScreen(ManageBookingsScreen);
        expect(await screen.findByText('Мастеров пока нет')).toBeTruthy();
        fireEvent.press(screen.getByTestId('calendar-add-staff'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageStaffNew', { bizId: 'biz-1', tz: 'Asia/Bishkek' });
        day.unmount();

        renderScreen(ManageNewBookingScreen);
        expect(await screen.findByText('Чтобы записать клиента, нужны филиал, услуга и мастер.')).toBeTruthy();
        fireEvent.press(screen.getByTestId('manage-new-booking-steps'));
        expect(mockNavigate).toHaveBeenLastCalledWith('ManageOverview', { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' });
    });
});

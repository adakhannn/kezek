import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { createTranslate } from '../../../i18n/translate';
import { apiRequest } from '../../../lib/api';
import { resetCurrentBusiness } from '../../../screens/manage/currentBusiness';
import FinancePackagesSection from '../../../screens/manage/finance/FinancePackagesSection';
import ManageCashReportScreen from '../../../screens/manage/finance/ManageCashReportScreen';
import { canRevertUse, cancelledPackageIds, parsePackagesFinance } from '../../../screens/manage/finance/packagesFinanceData';
import CancelPackageModal from '../../../screens/manage/visitPackages/CancelPackageModal';
import { fetchSoldPackages, packageRefusalMessage, type SoldPackage } from '../../../screens/manage/visitPackages/visitPackagesData';
import { createTestQueryClient } from '../../testQueryClient';

/*
 * Review of the visit packages fix pack (2026-12-11): S2 refunds in the cash report and the packages
 * section, S4 no revert on a cancelled package, S5 the 409 PACKAGE_VISIT_PENDING cancel refusal, N8 the
 * expired package cancel text, N1 the sold list filters.
 */

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }),
    useRoute: () => ({ params: { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' } }),
}));
let mockUuid = 0;
jest.mock('expo-crypto', () => ({ randomUUID: () => `00000000-0000-4000-8000-${String(++mockUuid).padStart(12, '0')}` }));
const mockShowToast = jest.fn();
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const ru = createTranslate('ru');
const wrap = (node: React.ReactElement) => render(<QueryClientProvider client={createTestQueryClient()}>{node}</QueryClientProvider>);
const refusal = (message: string, code: string) => Object.assign(new Error(message), {
    status: 409,
    details: { ok: false, error: 'conflict', message, details: { code } },
});

jest.setTimeout(20000);

beforeEach(() => {
    api.mockReset();
    mockShowToast.mockReset();
    resetCurrentBusiness();
});

const branch = (overrides: Record<string, unknown>) => ({
    branchId: 'br-1', branchName: 'Центр', cash: 3000, card: 0, transfer: 0, nonCash: 0, packageAmount: 0, packageVisits: 0,
    tips: 0, cashPayouts: 0, packageSales: 0, packageSalesCash: 0, expectedCash: 3000, linesCount: 2, shiftsCount: 1, openShifts: 0, ...overrides,
});

describe('S2: «Касса за день» shows package refunds like the website', () => {
    test('the refund and its cash part explain the lower expected cash; a branch with only a refund is shown', async () => {
        api.mockImplementation(async (endpoint: string) => endpoint.startsWith('/api/dashboard/finance/cash-report')
            ? {
                ok: true,
                data: {
                    date: '2026-12-11',
                    branches: [
                        branch({ packageRefunds: 3200, packageRefundsCash: 3200, expectedCash: -200 }),
                        branch({ branchId: 'br-2', branchName: 'Юг', linesCount: 0, cash: 0, packageRefunds: 1000, packageRefundsCash: 0, expectedCash: 0 }),
                    ],
                },
            }
            : { ok: true });
        wrap(<ManageCashReportScreen />);

        expect(await screen.findByText('Центр', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByTestId('cash-package-refunds-br-1')).toBeTruthy();
        expect(screen.getAllByText('Возвраты за пакеты')).toHaveLength(2);
        expect(screen.getByTestId('cash-package-refunds-hint-br-1').props.children).toBe('Наличными: 3 200 сом — вычтено из ожидаемой суммы в кассе');
        expect(screen.getByText('Юг')).toBeTruthy();
        expect(screen.getByTestId('cash-package-refunds-hint-br-2').props.children).toBe('Наличными: 0 сом — вычтено из ожидаемой суммы в кассе');
    });

    test('an older answer without refund fields shows no refund line', async () => {
        api.mockImplementation(async (endpoint: string) => endpoint.startsWith('/api/dashboard/finance/cash-report')
            ? { ok: true, data: { date: '2026-12-11', branches: [branch({})] } }
            : { ok: true });
        wrap(<ManageCashReportScreen />);

        expect(await screen.findByText('Центр', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByText('Возвраты за пакеты')).toBeNull();
    });
});

const use = (patch: Record<string, unknown>) => ({
    id: 'u-1', packageId: 'pkg-1', usedAt: '2026-12-04T06:00:00Z', clientName: 'Айпери', planName: '5 визитов',
    visitAmount: 800, prepaid: true, revertedAt: null, ...patch,
});
const financeReport = (patch: Record<string, unknown> = {}) => ({
    sales: { count: 1, total: 4000, cash: 4000, card: 0, transfer: 0 },
    refunds: { count: 1, total: 3200, cash: 3200, card: 0, transfer: 0 },
    refundsList: [{
        id: 'pkg-1', cancelledAt: '2026-12-05T08:00:00Z', soldAt: '2026-12-01T06:00:00Z', clientName: 'Айпери', planName: '5 визитов',
        salePrice: 4000, refundAmount: 3200, paymentMethod: 'cash', branchId: 'br-1', reason: 'Переезжает', cancelledByName: 'Owner',
    }],
    advanceRemaining: 0, advancePackages: 0, expiredUnused: 0,
    salesList: [{ id: 'pkg-1', soldAt: '2026-12-01T06:00:00Z', clientName: 'Айпери', planName: '5 визитов', salePrice: 4000, paymentMethod: 'cash', cancelledAt: '2026-12-05T08:00:00Z' }],
    uses: [use({}), use({ id: 'u-2', packageId: 'pkg-2', clientName: 'Бакыт' })],
    ...patch,
});

describe('S2/S4: the packages section', () => {
    test('shows the refunds of the period (who, when, why, how much, how) and no revert for a cancelled package', async () => {
        api.mockResolvedValue({ ok: true, data: financeReport() });
        wrap(<FinancePackagesSection bizId="biz-1" period="month" anchor="2026-12-07" branchId="all" timeZone="Asia/Bishkek" />);

        expect(await screen.findByText('Возвраты по отменённым пакетам', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText('Возвращено клиентам: 1. Наличными: 3 200 сом.')).toBeTruthy();
        expect(screen.getByText('Отменённые продажи за период')).toBeTruthy();
        expect(screen.getByText('5 декабря 2026 · 5 визитов · Наличные')).toBeTruthy();
        expect(screen.getByText('Переезжает (Owner)')).toBeTruthy();
        // u-1 is a visit of the cancelled pkg-1: nothing to revert; u-2 is of an active package.
        expect(screen.queryByTestId('package-use-revert-u-1')).toBeNull();
        expect(screen.getByTestId('package-use-revert-u-2')).toBeTruthy();
    });

    test('a revert refused with 409 PACKAGE_CANCELLED shows the server reason, once', async () => {
        let reverts = 0;
        api.mockImplementation(async (endpoint: string, options?: RequestInit) => {
            if (endpoint === '/me/current-business') return { ok: true };
            if (options?.method === 'POST') {
                reverts += 1;
                throw refusal('Пакет отменён — списание по нему вернуть нельзя.', 'PACKAGE_CANCELLED');
            }
            return { ok: true, data: financeReport({ refunds: undefined, refundsList: undefined, salesList: [] }) };
        });
        wrap(<FinancePackagesSection bizId="biz-1" period="month" anchor="2026-12-07" branchId="all" timeZone="Asia/Bishkek" />);

        fireEvent.press(await screen.findByTestId('package-use-revert-u-1', {}, { timeout: 5000 }));
        fireEvent.changeText(screen.getByTestId('revert-use-reason'), 'Ошибочно списали');
        fireEvent.press(screen.getByTestId('revert-use-confirm'));
        expect(await screen.findByText('Пакет отменён — списание по нему вернуть нельзя.')).toBeTruthy();
        expect(reverts).toBe(1);
    });

    test('the cancelled set comes from the use flag, the cancelled sale and the refund', () => {
        const report = parsePackagesFinance(financeReport({
            refundsList: [],
            salesList: [],
            uses: [use({ packageCancelledAt: '2026-12-05T08:00:00Z' }), use({ id: 'u-2', packageId: 'pkg-2' })],
        }));
        const cancelled = cancelledPackageIds(report);
        expect([...cancelled]).toEqual(['pkg-1']);
        expect(canRevertUse(report.uses[0], cancelled)).toBe(false);
        expect(canRevertUse(report.uses[1], cancelled)).toBe(true);
        // An older answer without refunds: zero totals, an empty list.
        const old = parsePackagesFinance(financeReport({ refunds: undefined, refundsList: undefined }));
        expect(old.refunds).toEqual({ count: 0, total: 0, cash: 0, card: 0, transfer: 0 });
        expect(old.refundsList).toEqual([]);
    });
});

describe('S4/S5: package refusals keep the server text', () => {
    test('PACKAGE_CANCELLED and PACKAGE_VISIT_PENDING: the server message in the app language, else ours; other errors are not ours', () => {
        expect(packageRefusalMessage(refusal('Сначала закройте смену с визитом по этому пакету.', 'PACKAGE_VISIT_PENDING'), ru))
            .toBe('Сначала закройте смену с визитом по этому пакету.');
        expect(packageRefusalMessage(refusal('PACKAGE_VISIT_PENDING', 'PACKAGE_VISIT_PENDING'), ru))
            .toBe('Сначала закройте смену с визитом по этому пакету');
        expect(packageRefusalMessage(refusal('The package was cancelled', 'PACKAGE_CANCELLED'), ru)).toBe('Пакет уже отменён. Обновите список.');
        expect(packageRefusalMessage(refusal('Сумма возврата изменилась', 'PACKAGE_REFUND_CHANGED'), ru)).toBeNull();
        expect(packageRefusalMessage(new Error('boom'), ru)).toBeNull();
    });
});

const soldPackage = (patch: Partial<SoldPackage>): SoldPackage => ({
    id: 'pkg-1', client_id: 'c-1', client_name: 'Айпери', plan_id: 'p-1', remaining_visits: 2, valid_until: '2026-12-01',
    purchased_at: '2026-11-01T06:00:00Z', plan_name_ru: '5 визитов', plan_name_ky: null, plan_name_en: null, plan_visit_count: 5,
    visits_total: 5, kind: 'prepaid', sale_price: 4000, payment_method: 'cash', status: 'active', refund_preview: 1600, ...patch,
} as SoldPackage);

describe('S5/N8: the cancel confirm', () => {
    test('an expired package shows the server refund 0 and why', () => {
        wrap(<CancelPackageModal bizId="biz-1" pkg={soldPackage({ status: 'expired', refund_preview: 0 })} clientName="Айпери" onClose={jest.fn()} />);
        expect(screen.getByTestId('cancel-package-refund').props.children)
            .toBe('Возврат: 0 сом — срок пакета истёк, неиспользованные визиты не возвращаются');
    });

    test('an expired package the server still prices is shown with that amount', () => {
        wrap(<CancelPackageModal bizId="biz-1" pkg={soldPackage({ status: 'expired', refund_preview: 1600 })} clientName="Айпери" onClose={jest.fn()} />);
        expect(screen.getByTestId('cancel-package-refund').props.children).toBe('Вернуть клиенту: 1 600 сом, Наличные');
    });

    test('409 PACKAGE_VISIT_PENDING shows «close the shift first» and does not retry by itself', async () => {
        const onClose = jest.fn();
        api.mockImplementation(async (endpoint: string) => {
            if (endpoint === '/me/current-business') return { ok: true };
            throw refusal('Сначала закройте смену с визитом по этому пакету', 'PACKAGE_VISIT_PENDING');
        });
        wrap(<CancelPackageModal bizId="biz-1" pkg={soldPackage({})} clientName="Айпери" onClose={onClose} />);

        fireEvent.changeText(screen.getByTestId('cancel-package-reason'), 'Переезжает');
        fireEvent.press(screen.getByTestId('cancel-package-confirm'));
        expect(await screen.findByText('Сначала закройте смену с визитом по этому пакету')).toBeTruthy();
        await new Promise((resolve) => setTimeout(resolve, 50));
        const cancels = api.mock.calls.filter(([endpoint]) => endpoint !== '/me/current-business');
        expect(cancels).toHaveLength(1);
        expect(cancels[0][1]?.headers).toMatchObject({ 'X-Kezek-Biz-Id': 'biz-1' });
        expect(onClose).not.toHaveBeenCalled();
        expect(screen.getByTestId('cancel-package-refund').props.children).toBe('Вернуть клиенту: 1 600 сом, Наличные');
    });
});

describe('N1: sold list filters', () => {
    test('«Истёкшие» asks for expired and keeps only expired rows from a server that still mixes in used up and cancelled', async () => {
        api.mockResolvedValue({ ok: true, data: { packages: [
            soldPackage({ id: 'a', status: 'expired' }),
            soldPackage({ id: 'b', status: 'used_up' }),
            soldPackage({ id: 'c', status: 'cancelled' }),
            soldPackage({ id: 'd', status: undefined }),
        ] } });
        const rows = await fetchSoldPackages('expired', '');
        expect(api).toHaveBeenCalledWith('/api/dashboard/visit-packages?status=expired');
        expect(rows.map((row) => row.id)).toEqual(['a', 'd']);
    });

    test('used up and cancelled are exact server filters; «Все» sends no status', async () => {
        api.mockResolvedValue({ ok: true, data: { packages: [soldPackage({ id: 'b', status: 'used_up' })] } });
        expect((await fetchSoldPackages('used_up', 'br-1')).map((row) => row.id)).toEqual(['b']);
        expect(api).toHaveBeenLastCalledWith('/api/dashboard/visit-packages?status=used_up&branchId=br-1');
        await fetchSoldPackages('cancelled', '');
        expect(api).toHaveBeenLastCalledWith('/api/dashboard/visit-packages?status=cancelled');
        await fetchSoldPackages('all', '');
        expect(api).toHaveBeenLastCalledWith('/api/dashboard/visit-packages');
    });
});

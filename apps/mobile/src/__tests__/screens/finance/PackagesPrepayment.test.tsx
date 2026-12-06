import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { createTranslate } from '../../../i18n/translate';
import { apiRequest } from '../../../lib/api';
import FinancePackagesSection from '../../../screens/manage/finance/FinancePackagesSection';
import SellPackageModal from '../../../screens/manage/visitPackages/SellPackageModal';
import {
    NEW_PLAN_FORM,
    parsePlanPrice,
    planFormError,
    planPayload,
    planTerms,
} from '../../../screens/manage/visitPackages/visitPackagesData';
import { createTestQueryClient } from '../../testQueryClient';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000042' }));
const mockShowToast = jest.fn();
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const ru = createTranslate('ru');
const wrap = (node: React.ReactElement) => render(<QueryClientProvider client={createTestQueryClient()}>{node}</QueryClientProvider>);

const report = (uses: unknown[]) => ({
    ok: true,
    data: {
        sales: { count: 2, total: 9000, cash: 6000, card: 3000, transfer: 0 },
        advanceRemaining: 5400, advancePackages: 2, expiredUnused: 0,
        salesList: [{ id: 's-1', soldAt: '2026-12-03T06:00:00Z', clientName: 'Айпери', planName: '5 визитов', salePrice: 6000, paymentMethod: 'cash' }],
        uses,
    },
});

jest.setTimeout(20000);

beforeEach(() => {
    api.mockReset();
    mockShowToast.mockReset();
});

describe('packages as a prepayment', () => {
    test('the plan price: empty is a discount card, otherwise above 0 in whole tyiyn; it is always sent', () => {
        expect(parsePlanPrice('')).toBeNull();
        expect(parsePlanPrice('4 500,50')).toBe(4500.5);
        const form = { ...NEW_PLAN_FORM, name_ru: 'Пакет' };
        expect(planFormError({ ...form, price: Number.NaN }, ru)).toBe('Цена пакета: больше 0 и не больше 100 000 000, до тыйына');
        expect(planFormError({ ...form, price: 10.555 }, ru)).toBe('Цена пакета: больше 0 и не больше 100 000 000, до тыйына');
        expect(planFormError({ ...form, price: 4500 }, ru)).toBeNull();
        expect(planPayload({ ...form, price: 4500 }, false)).toMatchObject({ price: 4500 });
        expect(planPayload({ ...form, price: null }, true)).toMatchObject({ price: null });
        expect(planTerms({ ...form, price: 4500 }, ru)).toBe('Визиты: 5, Срок (дней): 30, Цена: 4 500 сом');
    });

    test('selling a priced plan asks how the client paid and sends it', async () => {
        api.mockImplementation(async (endpoint: string) => {
            if (endpoint === '/api/dashboard/visit-package-plans') {
                return { ok: true, data: { plans: [{ ...NEW_PLAN_FORM, id: 'plan-1', name_ru: '5 визитов', is_active: true, price: '4500' }] } };
            }
            return { ok: true, data: { package: {} } };
        });
        wrap(<SellPackageModal bizId="biz-1" visible clientId="client-1" clientName="Айпери" onClose={jest.fn()} />);

        fireEvent.press(await screen.findByText('Перевод', {}, { timeout: 5000 }));
        fireEvent.press(screen.getByText('Продать пакет'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/dashboard/clients/client-1/visit-packages', expect.objectContaining({
            method: 'POST',
            body: JSON.stringify({ plan_id: 'plan-1', payment_method: 'transfer' }),
        })));
    });

    test('a discount card is sold without a payment method', async () => {
        api.mockImplementation(async (endpoint: string) => {
            if (endpoint === '/api/dashboard/visit-package-plans') {
                return { ok: true, data: { plans: [{ ...NEW_PLAN_FORM, id: 'plan-2', name_ru: 'Карта', is_active: true, price: null }] } };
            }
            return { ok: true, data: { package: {} } };
        });
        wrap(<SellPackageModal bizId="biz-1" visible clientId="client-1" clientName="Айпери" onClose={jest.fn()} />);

        expect(await screen.findByText('Карта', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByText('Как оплатили')).toBeNull();
        fireEvent.press(screen.getByText('Продать пакет'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/dashboard/clients/client-1/visit-packages', expect.objectContaining({
            body: JSON.stringify({ plan_id: 'plan-2' }),
        })));
    });

    test('Finance shows package sales, the advance and the visits; a visit in a closed shift cannot be undone', async () => {
        const use = { id: 'u-1', usedAt: '2026-12-04T06:00:00Z', clientName: 'Айпери', planName: '5 визитов', visitAmount: 1200, prepaid: true, revertedAt: null };
        const undone = { id: 'u-2', usedAt: '2026-12-02T06:00:00Z', clientName: 'Бакыт', planName: 'Карта', visitAmount: 800, prepaid: false, revertedAt: '2026-12-02T07:00:00Z', revertReason: 'Не тот клиент', revertedByName: 'Owner' };
        let reverts = 0;
        api.mockImplementation(async (endpoint: string, options?: RequestInit) => {
            if (options?.method === 'POST') {
                reverts += 1;
                if (reverts === 1) {
                    throw Object.assign(new Error('Визит уже учтён в закрытой смене — отменить списание нельзя.'), { status: 400 });
                }
                return { ok: true, data: { useId: 'u-1', remainingVisits: 4, alreadyReverted: false } };
            }
            return report([use, undone]);
        });
        wrap(<FinancePackagesSection bizId="biz-1" period="month" anchor="2026-12-07" branchId="br-1" timeZone="Asia/Bishkek" />);

        expect(await screen.findByText('9 000 сом')).toBeTruthy();
        expect(api).toHaveBeenCalledWith('/api/dashboard/finance/packages?dateFrom=2026-12-01&dateTo=2026-12-31&branchId=br-1');
        expect(screen.getByText('Аванс по пакетам (остаток)')).toBeTruthy();
        expect(screen.getByText('5 400 сом')).toBeTruthy();
        expect(screen.getByText('Отменено: Не тот клиент (Owner)')).toBeTruthy();
        expect(screen.queryByTestId('package-use-revert-u-2')).toBeNull();

        fireEvent.press(screen.getByTestId('package-use-revert-u-1'));
        fireEvent.press(await screen.findByTestId('revert-use-confirm'));
        expect(await screen.findAllByText('Почему отменяете списание визита? Не короче 3 символов.')).toBeTruthy();
        expect(reverts).toBe(0);

        fireEvent.changeText(screen.getByTestId('revert-use-reason'), 'Ошибочно списали');
        fireEvent.press(screen.getByTestId('revert-use-confirm'));
        expect(await screen.findByText('Визит уже учтён в закрытой смене — отменить списание нельзя.')).toBeTruthy();

        fireEvent.press(screen.getByTestId('revert-use-confirm'));
        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Визит возвращён в пакет', 'success'));
        const post = api.mock.calls.find(([, options]) => options?.method === 'POST');
        expect(post?.[0]).toBe('/api/dashboard/visit-packages/uses/u-1/revert');
        expect(JSON.parse(String(post?.[1]?.body))).toEqual({ reason: 'Ошибочно списали' });
    });

    test('Finance without package activity says where packages are sold', async () => {
        api.mockResolvedValue({ ok: true, data: { sales: { count: 0, total: 0, cash: 0, card: 0, transfer: 0 }, advanceRemaining: 0, advancePackages: 0, expiredUnused: 0, salesList: [], uses: [] } });
        wrap(<FinancePackagesSection bizId="biz-1" period="day" anchor="2026-12-07" branchId="all" />);
        expect(await screen.findByText('За период нет продаж и списаний пакетов')).toBeTruthy();
    });
});

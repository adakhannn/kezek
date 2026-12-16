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
let mockUuid = 0;
jest.mock('expo-crypto', () => ({ randomUUID: () => `00000000-0000-4000-8000-${String(++mockUuid).padStart(12, '0')}` }));
const mockShowToast = jest.fn();
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const ru = createTranslate('ru');
const ONE_BRANCH = [{ id: 'br-1', name: 'Центр' }];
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
        wrap(<SellPackageModal bizId="biz-1" visible clientId="client-1" clientName="Айпери" branches={ONE_BRANCH} onClose={jest.fn()} />);

        fireEvent.press(await screen.findByText('Перевод', {}, { timeout: 5000 }));
        fireEvent.press(screen.getByText('Продать за 4 500 сом'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/dashboard/clients/client-1/visit-packages', expect.objectContaining({
            method: 'POST',
            body: JSON.stringify({ plan_id: 'plan-1', payment_method: 'transfer', branch_id: 'br-1', expected_price: 4500 }),
        })));
    });

    test('a discount card is sold without a payment method', async () => {
        api.mockImplementation(async (endpoint: string) => {
            if (endpoint === '/api/dashboard/visit-package-plans') {
                return { ok: true, data: { plans: [{ ...NEW_PLAN_FORM, id: 'plan-2', name_ru: 'Карта', is_active: true, price: null }] } };
            }
            return { ok: true, data: { package: {} } };
        });
        wrap(<SellPackageModal bizId="biz-1" visible clientId="client-1" clientName="Айпери" branches={ONE_BRANCH} onClose={jest.fn()} />);

        expect(await screen.findByText('Карта', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByText('Как оплатили')).toBeNull();
        fireEvent.press(screen.getByText('Продать пакет'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/dashboard/clients/client-1/visit-packages', expect.objectContaining({
            body: JSON.stringify({ plan_id: 'plan-2', branch_id: 'br-1', expected_price: null }),
        })));
    });

    test('with several branches the sale asks for the branch (limited to the plan\'s branches), then sends it with the price seen', async () => {
        api.mockImplementation(async (endpoint: string) => {
            if (endpoint === '/api/dashboard/visit-package-plans') {
                return { ok: true, data: { plans: [{ ...NEW_PLAN_FORM, id: 'plan-1', name_ru: '5 визитов', is_active: true, price: 4500, branch_ids: ['br-2', 'br-3'] }] } };
            }
            return { ok: true, data: { package: {} } };
        });
        const client = createTestQueryClient();
        const invalidate = jest.spyOn(client, 'invalidateQueries');
        const onClose = jest.fn();
        render(
            <QueryClientProvider client={client}>
                <SellPackageModal
                    bizId="biz-1" visible clientId="client-1" clientName="Айпери" clientPhone="+996555000111" clientEmail={null}
                    branches={[{ id: 'br-1', name: 'Центр' }, { id: 'br-2', name: 'Восток' }, { id: 'br-3', name: 'Юг' }]}
                    defaultBranchId="br-1"
                    onClose={onClose}
                />
            </QueryClientProvider>,
        );

        expect(await screen.findByText('Восток', {}, { timeout: 5000 })).toBeTruthy();
        // The desk's branch is not one of the plan's: nothing is preselected and «Центр» is not offered.
        expect(screen.queryByText('Центр')).toBeNull();
        fireEvent.press(screen.getByTestId('sell-confirm'));
        expect(await screen.findByText('Выберите филиал продажи')).toBeTruthy();
        expect(api).not.toHaveBeenCalledWith('/api/dashboard/clients/client-1/visit-packages', expect.anything());

        fireEvent.press(screen.getByText('Юг'));
        fireEvent.press(screen.getByTestId('sell-confirm'));
        await waitFor(() => expect(onClose).toHaveBeenCalled());
        expect(api).toHaveBeenCalledWith('/api/dashboard/clients/client-1/visit-packages', expect.objectContaining({
            body: JSON.stringify({ plan_id: 'plan-1', payment_method: 'cash', branch_id: 'br-3', expected_price: 4500, client_phone: '+996555000111' }),
        }));
        // MOBILE M8: the sold list, finance and the cash report are refreshed.
        for (const key of ['manage-visit-sold', 'manage-packages-finance', 'manage-cash-report', 'manage-finance-all']) {
            expect(invalidate).toHaveBeenCalledWith({ queryKey: [key] });
        }
    });

    test('a 409 shows the server reason, reloads the plans and the next tap is a new attempt with a new key (MOBILE M7)', async () => {
        let price = 4500;
        let plansRead = 0;
        const keys: string[] = [];
        api.mockImplementation(async (endpoint: string, options?: RequestInit) => {
            if (endpoint === '/api/dashboard/visit-package-plans') {
                plansRead += 1;
                return { ok: true, data: { plans: [{ ...NEW_PLAN_FORM, id: 'plan-1', name_ru: '5 визитов', is_active: true, price }] } };
            }
            if (endpoint === '/me/current-business') return { ok: true };
            keys.push(String((options?.headers as Record<string, string>)['Idempotency-Key']));
            if (keys.length === 1) {
                price = 5000;
                throw Object.assign(new Error('Цена пакета изменилась: теперь 5 000 сом. Проверьте и продайте ещё раз.'), {
                    status: 409,
                    details: { ok: false, error: 'conflict', details: { code: 'PACKAGE_PRICE_CHANGED', price: 5000 } },
                });
            }
            return { ok: true, data: { package: {} } };
        });
        wrap(<SellPackageModal bizId="biz-1" visible clientId="client-1" clientName="Айпери" branches={ONE_BRANCH} onClose={jest.fn()} />);

        fireEvent.press(await screen.findByText('Продать за 4 500 сом', {}, { timeout: 5000 }));
        expect(await screen.findByText('Цена пакета изменилась: теперь 5 000 сом. Проверьте и продайте ещё раз.')).toBeTruthy();
        expect(await screen.findByText('Продать за 5 000 сом')).toBeTruthy();
        expect(plansRead).toBe(2);

        fireEvent.press(screen.getByText('Продать за 5 000 сом'));
        await waitFor(() => expect(keys).toHaveLength(2));
        expect(keys[1]).not.toBe(keys[0]);
        const sales = api.mock.calls.filter(([endpoint]) => endpoint === '/api/dashboard/clients/client-1/visit-packages');
        const lastBody = JSON.parse(String(sales[sales.length - 1][1]?.body));
        expect(lastBody).toMatchObject({ expected_price: 5000 });
    });

    test('a lost answer keeps the key: the retry cannot sell twice', async () => {
        const keys: string[] = [];
        api.mockImplementation(async (endpoint: string, options?: RequestInit) => {
            if (endpoint === '/api/dashboard/visit-package-plans') {
                return { ok: true, data: { plans: [{ ...NEW_PLAN_FORM, id: 'plan-2', name_ru: 'Карта', is_active: true, price: null }] } };
            }
            if (endpoint === '/me/current-business') return { ok: true };
            keys.push(String((options?.headers as Record<string, string>)['Idempotency-Key']));
            if (keys.length === 1) throw Object.assign(new Error('Network request failed'), { name: 'TypeError' });
            return { ok: true, data: { package: {} } };
        });
        wrap(<SellPackageModal bizId="biz-1" visible clientId="client-1" clientName="Айпери" branches={ONE_BRANCH} onClose={jest.fn()} />);

        expect(await screen.findByText('Карта', {}, { timeout: 5000 })).toBeTruthy();
        fireEvent.press(screen.getByTestId('sell-confirm'));
        expect(await screen.findByText('Нет подключения к интернету. Проверьте соединение и попробуйте снова.')).toBeTruthy();
        fireEvent.press(screen.getByTestId('sell-confirm'));
        await waitFor(() => expect(keys).toHaveLength(2));
        expect(keys[1]).toBe(keys[0]);
    });

    test('Finance shows package sales, the advance and the visits; a visit in a closed shift cannot be undone', async () => {
        const use = { id: 'u-1', usedAt: '2026-12-04T06:00:00Z', clientName: 'Айпери', planName: '5 визитов', visitAmount: 1200, prepaid: true, revertedAt: null };
        const undone = { id: 'u-2', usedAt: '2026-12-02T06:00:00Z', clientName: 'Бакыт', planName: 'Карта', visitAmount: 800, prepaid: false, revertedAt: '2026-12-02T07:00:00Z', revertReason: 'Не тот клиент', revertedByName: 'Owner' };
        let reverts = 0;
        api.mockImplementation(async (endpoint: string, options?: RequestInit) => {
            if (endpoint === '/me/current-business') return { ok: true };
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
        const post = api.mock.calls.find(([path, options]) => options?.method === 'POST' && path !== '/me/current-business');
        expect(post?.[0]).toBe('/api/dashboard/visit-packages/uses/u-1/revert');
        expect(JSON.parse(String(post?.[1]?.body))).toEqual({ reason: 'Ошибочно списали' });
        expect(post?.[1]?.headers).toMatchObject({ 'X-Kezek-Biz-Id': 'biz-1' });
    });

    test('a switched-off section: no empty block in Finance, but money that exists is shown', async () => {
        const answer = (count: number) => async (endpoint: string) => (endpoint.startsWith('/api/me/business-sections')
            ? { ok: true, biz_id: 'biz-1', can_edit: true, sections: { visit_packages: 'off' } }
            : { ok: true, data: { sales: { count, total: count * 3000, cash: count * 3000, card: 0, transfer: 0 }, advanceRemaining: 0, advancePackages: 0, expiredUnused: 0, salesList: [], uses: [] } });
        api.mockImplementation(answer(0));
        wrap(<FinancePackagesSection bizId="biz-1" period="day" anchor="2026-12-07" branchId="all" />);
        await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
        await waitFor(() => expect(screen.queryByTestId('finance-packages')).toBeNull());

        api.mockImplementation(answer(1));
        wrap(<FinancePackagesSection bizId="biz-1" period="day" anchor="2026-12-07" branchId="all" />);
        expect(await screen.findByText('3 000 сом')).toBeTruthy();
    });

    test('Finance without package activity says where packages are sold', async () => {
        api.mockResolvedValue({ ok: true, data: { sales: { count: 0, total: 0, cash: 0, card: 0, transfer: 0 }, advanceRemaining: 0, advancePackages: 0, expiredUnused: 0, salesList: [], uses: [] } });
        wrap(<FinancePackagesSection bizId="biz-1" period="day" anchor="2026-12-07" branchId="all" />);
        expect(await screen.findByText('За период нет продаж и списаний пакетов')).toBeTruthy();
    });
});

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { apiRequest } from '../../../lib/api';
import { supabase } from '../../../lib/supabase';
import { resetCurrentBusiness } from '../../../screens/manage/currentBusiness';
import ManageVisitPackagePlanScreen from '../../../screens/manage/visitPackages/ManageVisitPackagePlanScreen';
import { createTestQueryClient } from '../../testQueryClient';

/*
 * Visit packages fix pack, item 21 (MOBILE H1, M1, M6): the plan form reads numbers strictly, a type switch
 * asks for the value again, a prepaid plan has no discount fields, and editing says sold packages keep
 * their terms (D1).
 */

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../lib/supabase', () => ({ supabase: { from: jest.fn() } }));

const mockGoBack = jest.fn();
let mockParams: Record<string, unknown> = { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' };
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: jest.fn(), goBack: mockGoBack }),
    useRoute: () => ({ params: mockParams }),
}));
jest.mock('../../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: jest.fn(async () => true) }) }));
const mockShowToast = jest.fn();
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const from = supabase.from as jest.Mock;

const PLAN = {
    id: 'p-1', name_ru: 'Карта 10%', name_ky: null, name_en: null, visit_count: 5, validity_days: 30,
    discount_type: 'percent', discount_value: '10', service_id: null, branch_ids: null, is_active: true, price: null,
};

function table(rows: unknown) {
    const result = { data: rows, error: null };
    const chain: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'order']) chain[method] = jest.fn(() => chain);
    chain.maybeSingle = jest.fn(async () => result);
    chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve);
    return chain;
}

function mockTables(plan: unknown = null) {
    from.mockImplementation((name: string) => {
        if (name === 'branches') return table([{ id: 'br-1', name: 'Центр' }]);
        if (name === 'services') return table([]);
        return table(plan);
    });
}

const renderForm = () => render(
    <QueryClientProvider client={createTestQueryClient()}>
        <ManageVisitPackagePlanScreen />
    </QueryClientProvider>,
);

jest.setTimeout(20000);

beforeEach(() => {
    jest.clearAllMocks();
    resetCurrentBusiness();
    mockParams = { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' };
    api.mockImplementation(async () => ({ ok: true }));
});

test('switching to a fixed price asks for the price again; 0 is refused and nothing is sent (MOBILE H1)', async () => {
    mockTables();
    renderForm();

    fireEvent.changeText(await screen.findByTestId('visit-plan-name-ru', {}, { timeout: 5000 }), 'Карта');
    expect(screen.getByText('Скидка, %')).toBeTruthy();
    fireEvent.press(screen.getByText('Фиксированная цена за визит'));
    // The 10 % does not become 10 som per visit: the field is empty and labelled by type.
    expect(screen.getByText('Цена за визит')).toBeTruthy();
    expect(screen.getByTestId('visit-plan-discount').props.value).toBe('');

    fireEvent.press(screen.getByTestId('visit-plan-save'));
    expect(await screen.findByText('Цена за визит: больше 0 и не больше 100 000 сом')).toBeTruthy();
    fireEvent.changeText(screen.getByTestId('visit-plan-discount'), '0');
    fireEvent.press(screen.getByTestId('visit-plan-save'));
    expect(await screen.findByText('Цена за визит: больше 0 и не больше 100 000 сом')).toBeTruthy();
    expect(api).not.toHaveBeenCalledWith('/api/dashboard/visit-package-plans', expect.anything());

    fireEvent.changeText(screen.getByTestId('visit-plan-discount'), '1 200');
    fireEvent.press(screen.getByTestId('visit-plan-save'));
    await waitFor(() => expect(api).toHaveBeenCalledWith('/api/dashboard/visit-package-plans', expect.objectContaining({ method: 'POST' })));
    const body = JSON.parse(String(api.mock.calls.find(([endpoint]) => endpoint === '/api/dashboard/visit-package-plans')?.[1]?.body));
    expect(body).toMatchObject({ name_ru: 'Карта', discount_type: 'fixed_price', discount_value: 1200, price: null });
});

test('an empty visit count is an error, not 0 or 1', async () => {
    mockTables();
    renderForm();

    fireEvent.changeText(await screen.findByTestId('visit-plan-name-ru', {}, { timeout: 5000 }), 'Карта');
    fireEvent.changeText(screen.getByTestId('visit-plan-visits'), '');
    fireEvent.press(screen.getByTestId('visit-plan-save'));
    expect(await screen.findByText('Количество визитов: от 1 до 1000')).toBeTruthy();
    expect(api).not.toHaveBeenCalledWith('/api/dashboard/visit-package-plans', expect.anything());
});

test('a prepaid plan hides the discount and sends no discount terms (MOBILE M1)', async () => {
    mockTables();
    renderForm();

    fireEvent.changeText(await screen.findByTestId('visit-plan-name-ru', {}, { timeout: 5000 }), '5 визитов');
    fireEvent.changeText(screen.getByTestId('visit-plan-price'), '3 000');
    expect(screen.getByTestId('visit-plan-prepaid-note')).toBeTruthy();
    expect(screen.queryByTestId('visit-plan-discount')).toBeNull();

    fireEvent.press(screen.getByTestId('visit-plan-save'));
    await waitFor(() => expect(api).toHaveBeenCalledWith('/api/dashboard/visit-package-plans', expect.objectContaining({ method: 'POST' })));
    const body = JSON.parse(String(api.mock.calls.find(([endpoint]) => endpoint === '/api/dashboard/visit-package-plans')?.[1]?.body));
    expect(body.price).toBe(3000);
    expect(body).not.toHaveProperty('discount_type');
    expect(body).not.toHaveProperty('discount_value');
});

test('editing says changes reach new sales only (D1)', async () => {
    mockParams = { ...mockParams, planId: 'p-1' };
    mockTables(PLAN);
    renderForm();

    expect(await screen.findByText('Изменения действуют только для новых продаж. Уже проданные пакеты сохраняют свои условия.', {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByTestId('visit-plan-discount').props.value).toBe('10');
});

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { onlineManager, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@shared-client/api';

import { apiRequest } from '../../lib/api';
import { supabase } from '../../lib/supabase';
import { ServiceMastersSection } from '../../screens/manage/catalog/ServiceMastersSection';
import { resetCurrentBusiness } from '../../screens/manage/currentBusiness';
import { StaffServicesEditor } from '../../screens/manageStaff/StaffDetailSections';
import { createTestQueryClient } from '../testQueryClient';

jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));
const mockShowToast = jest.fn();
jest.mock('../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));
jest.mock('../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: jest.fn() }) }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));

const api = apiRequest as jest.Mock;
const from = supabase.from as jest.Mock;
const writes = jest.fn();
let links: { staff_id: string; service_id: string }[] = [];

/** The reads stay on the tables; any write to them fails the test. */
function mockTables(error: Error | null = null) {
    from.mockImplementation((table: string) => {
        const rows: Record<string, () => unknown[]> = {
            staff: () => [{ id: 'm1', full_name: 'Айбек', branch_id: 'b1', is_active: true }, { id: 'm2', full_name: 'Бакыт', branch_id: 'b1', is_active: true }],
            services: () => [{ id: 's1', name_ru: 'Стрижка', name_ky: null, name_en: null, duration_min: 45, branch_id: 'b1', active: true }],
            service_staff: () => links,
        };
        const builder: Record<string, unknown> = {};
        for (const method of ['select', 'eq', 'order']) builder[method] = () => builder;
        for (const method of ['insert', 'delete', 'upsert', 'update']) builder[method] = () => { writes(table, method); return builder; };
        builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve(error ? { data: null, error } : { data: rows[table](), error: null }).then(resolve);
        return builder;
    });
}

const show = (node: React.ReactElement) => render(<QueryClientProvider client={createTestQueryClient()}>{node}</QueryClientProvider>);
const puts = () => api.mock.calls.filter(([path]) => String(path).endsWith('/masters'));

beforeEach(() => {
    jest.clearAllMocks();
    resetCurrentBusiness();
    links = [{ staff_id: 'm1', service_id: 's1' }];
    mockTables();
    api.mockResolvedValue({ ok: true, data: {} });
});

afterEach(() => expect(writes).not.toHaveBeenCalled());

test('the masters of a service are switched through the route, on the business on screen (audit M19)', async () => {
    show(<ServiceMastersSection bizId="biz-1" serviceId="s1" branchId="b1" />);
    fireEvent.press(await screen.findByTestId('service-master-m2'));

    await waitFor(() => expect(puts()).toHaveLength(1));
    const [path, init] = puts()[0];
    expect(path).toBe('/dashboard/services/s1/masters');
    expect(init).toMatchObject({ method: 'PUT', headers: { 'X-Kezek-Biz-Id': 'biz-1' } });
    expect(JSON.parse(init.body)).toEqual({ staff_id: 'm2', enabled: true });
    expect(api.mock.calls[0]).toEqual(['/me/current-business', expect.objectContaining({ body: JSON.stringify({ bizId: 'biz-1' }) })]);

    await waitFor(() => expect(screen.getByTestId('service-master-m2').props.accessibilityState).toMatchObject({ checked: true, disabled: false }));
    fireEvent.press(screen.getByTestId('service-master-m1'));
    await waitFor(() => expect(puts()).toHaveLength(2));
    expect(JSON.parse(puts()[1][1].body)).toEqual({ staff_id: 'm1', enabled: false });
});

test('without a connection the list is not «no masters»', async () => {
    onlineManager.setOnline(false);
    mockTables(new TypeError('Network request failed'));
    try {
        show(<ServiceMastersSection bizId="biz-1" serviceId="s1" branchId="b1" />);
        expect((await screen.findAllByText('Не удалось загрузить данные')).length).toBeGreaterThan(0);
    } finally {
        onlineManager.setOnline(true);
    }
});

test('STAFF_NOT_IN_BRANCH: the server says why, the box stays off and the list is read again', async () => {
    api.mockImplementation(async (path: string) => {
        if (!path.endsWith('/masters')) return { ok: true };
        throw new ApiError('Сотрудник не работает в филиале этой услуги', 409, { ok: false, error: 'conflict', details: { code: 'STAFF_NOT_IN_BRANCH' } });
    });
    show(<ServiceMastersSection bizId="biz-1" serviceId="s1" branchId="b1" />);
    fireEvent.press(await screen.findByTestId('service-master-m2'));

    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Сотрудник не работает в филиале этой услуги', 'error'));
    expect(screen.getByTestId('service-master-m2').props.accessibilityState).toMatchObject({ checked: false });
    await waitFor(() => expect(from.mock.calls.filter(([table]) => table === 'staff')).toHaveLength(2));
});

test('the services of a master are switched through the same route, with its refusal shown', async () => {
    show(<StaffServicesEditor bizId="biz-1" staffId="m1" branchId="b1" />);
    fireEvent.press(await screen.findByTestId('staff-service-s1'));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0][0]).toBe('/dashboard/services/s1/masters');
    expect(JSON.parse(puts()[0][1].body)).toEqual({ staff_id: 'm1', enabled: false });

    api.mockRejectedValue(new ApiError('Сотрудник не работает в филиале этой услуги', 409, {}));
    await waitFor(() => expect(screen.getByTestId('staff-service-s1').props.accessibilityState).toMatchObject({ disabled: false }));
    fireEvent.press(screen.getByTestId('staff-service-s1'));
    // Under the ticks, where the person looks.
    expect(await screen.findByText('Сотрудник не работает в филиале этой услуги')).toBeTruthy();
});

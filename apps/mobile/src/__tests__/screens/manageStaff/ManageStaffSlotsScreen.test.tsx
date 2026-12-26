import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import { loadMasterDaySlots } from '@shared-client/slots';

import { supabase } from '../../../lib/supabase';
import ManageStaffSlotsScreen from '../../../screens/manageStaff/ManageStaffSlotsScreen';
import { createTestQueryClient } from '../../testQueryClient';

jest.mock('@shared-client/slots', () => ({ ...jest.requireActual('@shared-client/slots'), loadMasterDaySlots: jest.fn(async () => []) }));
jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../lib/supabase', () => ({ supabase: { from: jest.fn(), rpc: jest.fn(), auth: { getSession: jest.fn() } } }));
jest.mock('../../../screens/manage/currentBusiness', () => ({ ensureCurrentBusiness: jest.fn(async () => undefined) }));
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: jest.fn() }),
    useRoute: () => ({ params: { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek', staffId: 'st-1', staffName: 'Айгуль' } }),
}));

const slots = loadMasterDaySlots as jest.Mock;
const service = (id: string, branch_id: string) => ({ id, name_ru: `Услуга ${id}`, duration_min: 45, branch_id });

function serve(branches: string[], services: ReturnType<typeof service>[]) {
    (supabase.from as jest.Mock).mockImplementation((table: string) => {
        const data = table === 'branches' ? branches.map((id) => ({ id, name: `Филиал ${id}` })) : services;
        const builder: Record<string, unknown> = { order: jest.fn(async () => ({ data, error: null })) };
        for (const method of ['select', 'eq']) builder[method] = jest.fn(() => builder);
        return builder;
    });
}
const show = () => render(<QueryClientProvider client={createTestQueryClient()}><ManageStaffSlotsScreen /></QueryClientProvider>);

beforeEach(() => jest.clearAllMocks());

test('the only branch and the only service are chosen already: the free time is read at once', async () => {
    serve(['b1'], [service('s1', 'b1')]);
    show();
    await waitFor(() => expect(slots).toHaveBeenCalledWith(supabase, expect.objectContaining({ staffId: 'st-1', serviceIds: ['s1'] })), { timeout: 5000 });
    expect(screen.queryByText('Филиал b1')).toBeNull();
    expect(screen.getByTestId('slots-service-s1').props.accessibilityState).toMatchObject({ checked: true });
});

test('several services are chosen from; nothing chosen is not «no free time»', async () => {
    serve(['b1', 'b2'], [service('s1', 'b1'), service('s2', 'b1'), service('s3', 'b2')]);
    show();
    fireEvent.press(await screen.findByText('Филиал b1', {}, { timeout: 5000 }));
    expect(slots).not.toHaveBeenCalled();
    expect(screen.queryByText('Нет свободного времени')).toBeNull();
    fireEvent.press(screen.getByTestId('slots-service-s2'));
    await waitFor(() => expect(slots).toHaveBeenLastCalledWith(supabase, expect.objectContaining({ serviceIds: ['s2'] })));
    // Another branch forgets the service of the first one and takes its own only one.
    fireEvent.press(screen.getByText('Филиал b2'));
    await waitFor(() => expect(slots).toHaveBeenLastCalledWith(supabase, expect.objectContaining({ serviceIds: ['s3'] })));
});

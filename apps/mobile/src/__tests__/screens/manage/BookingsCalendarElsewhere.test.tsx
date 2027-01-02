import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react-native';

import { supabase } from '../../../lib/supabase';
import BookingsCalendarTab from '../../../screens/manage/bookings/BookingsCalendarTab';
import { createTestQueryClient } from '../../testQueryClient';

/** «День» of the owner: a time taken in the master's other business is said, as on the website. */
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));
jest.mock('../../../components/BookingsToDecideSection', () => ({ __esModule: true, default: () => null }));
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
jest.mock('../../../screens/manage/clients/clientNotes', () => ({ usePinnedNotes: () => ({}) }));

const staff = [{ id: 's-1', full_name: 'Фарух', branch_id: 'br-1' }, { id: 's-2', full_name: 'Бек', branch_id: 'br-1' }];
const show = () => render(
    <QueryClientProvider client={createTestQueryClient()}>
        <BookingsCalendarTab bizId="biz-1" timezone="Asia/Bishkek" options={{ staff, services: [], branches: [{ id: 'br-1', name: 'Центр' }] }} staffNotes={new Map()} />
    </QueryClientProvider>,
);
const rpc = (elsewhere: unknown) => (supabase.rpc as jest.Mock).mockImplementation(async (name: string) => (name === 'staff_elsewhere_times'
    ? elsewhere : { data: { total: 0, rows: [] }, error: null }));

it('the time is taken for its own master, without the place', async () => {
    rpc({ data: [{ staff_id: 's-1', start_at: '2026-10-19T12:00:00+06:00', end_at: '2026-10-19T13:00:00+06:00' }], error: null });
    show();
    expect(await screen.findByTestId('calendar-elsewhere-s-1')).toBeTruthy();
    expect(screen.getByText('Занят в другом месте')).toBeTruthy();
    expect(screen.getByText('12:00–13:00')).toBeTruthy();
    expect(screen.queryByTestId('calendar-elsewhere-s-2')).toBeNull();
});

it('without that answer the day is shown as it is', async () => {
    rpc({ data: null, error: { message: 'offline' } });
    show();
    expect(await screen.findByTestId('calendar-staff-s-1')).toBeTruthy();
    expect(screen.queryByText('Занят в другом месте')).toBeNull();
});

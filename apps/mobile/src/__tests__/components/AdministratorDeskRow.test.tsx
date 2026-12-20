import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { AdministratorDeskRow, fetchIsAdministrator } from '../../components/AdministratorDeskRow';
import { supabase } from '../../lib/supabase';
import { openWebAsCurrentUser } from '../../lib/webLinks';
import { createTestQueryClient } from '../testQueryClient';

jest.mock('../../lib/webLinks', () => ({ openWebAsCurrentUser: jest.fn(async () => undefined) }));
jest.mock('../../lib/currentUser', () => ({
    ...jest.requireActual('../../lib/currentUser'),
    fetchCurrentUser: jest.fn(async () => ({ id: 'user-1' })),
}));

const from = supabase.from as jest.Mock;
const openWeb = openWebAsCurrentUser as jest.Mock;

/** branch_admins answers a head count for the signed-in account. */
function branchAdmins(answer: { count: number | null; error: { message: string } | null }) {
    const eq = jest.fn(async () => answer);
    const select = jest.fn(() => ({ eq }));
    from.mockImplementation((table: string) => (table === 'branch_admins' ? { select } : { select: jest.fn(() => ({ eq: jest.fn(async () => ({ count: 0, error: null })) })) }));
    return { select, eq };
}

const show = () => render(<QueryClientProvider client={createTestQueryClient()}><AdministratorDeskRow /></QueryClientProvider>);

beforeEach(() => {
    jest.clearAllMocks();
});

test('an administrator of a branch sees that the branch bookings are on the website and opens /administrator (audit U15)', async () => {
    const { select, eq } = branchAdmins({ count: 1, error: null });
    show();
    fireEvent.press(await screen.findByText('Записи филиала ведутся на сайте'));
    await waitFor(() => expect(openWeb).toHaveBeenCalledWith('/administrator'));
    expect(select).toHaveBeenCalledWith('branch_id', { count: 'exact', head: true });
    expect(eq).toHaveBeenCalledWith('user_id', 'user-1');
});

test('anyone else sees nothing', async () => {
    branchAdmins({ count: 0, error: null });
    show();
    await waitFor(() => expect(from).toHaveBeenCalledWith('branch_admins'));
    expect(screen.queryByTestId('administrator-desk-row')).toBeNull();
});

test('a failed read is «not an administrator», never an error on the screen', async () => {
    branchAdmins({ count: null, error: { message: 'permission denied' } });
    await expect(fetchIsAdministrator('user-1')).resolves.toBe(false);
});

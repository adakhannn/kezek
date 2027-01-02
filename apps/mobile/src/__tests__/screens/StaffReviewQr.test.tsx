import { ApiError } from '@shared-client/api';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { apiRequest } from '../../lib/api';
import { supabase } from '../../lib/supabase';
import StaffScreen from '../../screens/StaffScreen';
import { staffCard, staffCardsQuery } from '../staffCards';
import { createTestQueryClient } from '../testQueryClient';

/** «QR для отзыва» on the master's visits done (audit P28), the website's ReviewQrButton. */
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));
jest.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'user-1' } }) }));
jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: jest.fn() }) }));
jest.mock('../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
jest.setTimeout(30000);

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const LINK = 'https://kelchi.kg/r/abc123';
const visit = (id: string, status: string) => ({
    id, status, start_at: '2026-01-01T03:00:00Z', end_at: '2026-01-01T04:00:00Z', client_name: 'Айпери', client_phone: null, service: { name_ru: 'Стрижка' },
});
let answer: () => Promise<unknown>;

beforeEach(() => {
    jest.clearAllMocks();
    answer = async () => ({ ok: true, data: { url: LINK, expiresAt: '2026-01-15T00:00:00Z' } });
    (supabase.from as jest.Mock).mockImplementation((table: string) => {
        if (table === 'staff') return staffCardsQuery([staffCard({ id: 'staff-1', biz_id: 'biz-1', full_name: 'Азамат' })]);
        const builder: Record<string, jest.Mock> = {};
        for (const method of ['select', 'eq', 'neq', 'gte', 'lt', 'order']) builder[method] = jest.fn(() => builder);
        builder.range = jest.fn(async () => ({ data: [visit('done', 'paid'), visit('open', 'confirmed'), { ...visit('later', 'confirmed'), start_at: '2099-01-01T03:00:00Z', end_at: '2099-01-01T04:00:00Z' }, visit('missed', 'no_show')], error: null }));
        return builder;
    });
    api.mockImplementation((async (path: string) => (path.endsWith('/review-link') ? answer() : { ok: true, data: [] })) as typeof apiRequest);
});

const press = async () => {
    render(<QueryClientProvider client={createTestQueryClient()}><StaffScreen /></QueryClientProvider>);
    fireEvent.press(await screen.findByTestId('review-qr-done', {}, { timeout: 10000 }));
};
const links = () => api.mock.calls.filter(([path]) => String(path).endsWith('/review-link'));

it('a visit done or begun has the button, one ahead does not; it asks for a link and draws it as a QR', async () => {
    await press();
    // With «Финансы» on a visit is «Выполнено» only after the shift: the client is asked while still in the chair.
    expect(screen.getByTestId('review-qr-open')).toBeTruthy();
    expect(screen.queryByTestId('review-qr-later')).toBeNull();
    expect(screen.queryByTestId('review-qr-missed')).toBeNull();

    expect((await screen.findByTestId('review-qr-code')).props.accessibilityLabel).toBe('Отзыв о визите');
    expect(links()).toEqual([['/api/bookings/done/review-link', { method: 'POST' }]]);
    expect(screen.getByText(LINK)).toBeTruthy();
    expect(screen.getByText(/^Покажите код клиенту/)).toBeTruthy();
});

it.each([
    ['already reviewed', 409, 'conflict', 'Клиент уже оставил отзыв об этом визите'],
    ['the sixth link', 429, 'rate_limit', 'Ссылок на отзыв для этого визита уже слишком много'],
])('%s: the server says why, nothing to retry', async (_name, status, code, message) => {
    answer = async () => { throw new ApiError(message, status, { ok: false, error: code, message }); };
    await press();
    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.queryByTestId('review-qr-code')).toBeNull();
    expect(screen.queryByTestId('review-qr-retry')).toBeNull();
});

it('no connection: a retry asks again and shows the code', async () => {
    answer = async () => { throw new TypeError('Network request failed'); };
    await press();
    const retry = await screen.findByTestId('review-qr-retry');
    answer = async () => ({ ok: true, data: { url: LINK } });
    fireEvent.press(retry);
    expect(await screen.findByTestId('review-qr-code')).toBeTruthy();
    expect(links()).toHaveLength(2);
});

it('pressed again before the first answer: only the last link is shown', async () => {
    const waiting: ((value: unknown) => void)[] = [];
    answer = () => new Promise((resolve) => { waiting.push(resolve); });
    await press();
    fireEvent.press(screen.getByTestId('review-qr-done'));
    await waitFor(() => expect(waiting).toHaveLength(2));
    await act(async () => { waiting[1]({ ok: true, data: { url: `${LINK}-2` } }); });
    await act(async () => { waiting[0]({ ok: true, data: { url: `${LINK}-1` } }); });
    expect(await screen.findByText(`${LINK}-2`)).toBeTruthy();
    expect(screen.queryByText(`${LINK}-1`)).toBeNull();
});

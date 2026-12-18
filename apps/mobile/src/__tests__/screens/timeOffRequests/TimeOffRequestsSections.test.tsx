/**
 * «Попросить выходной» (schedule step 9): the master asks on «Мой график» and withdraws; the owner approves or declines in «График»,
 * an approval over bookings lists them with «Закрыть и решить позже», the day-off group rule asks first. A 503 hides both blocks.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { apiRequest } from '../../../lib/api';
import TimeOffRequestsSection from '../../../screens/manageSchedule/TimeOffRequestsSection';
import StaffTimeOffRequestsSection from '../../../screens/staffSchedule/StaffTimeOffRequestsSection';
import { createTestQueryClient } from '../../testQueryClient';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../lib/supabase', () => ({ supabase: { from: jest.fn() } }));
jest.mock('../../../screens/manage/currentBusiness', () => ({ ensureCurrentBusiness: jest.fn(async () => undefined) }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));
const mockConfirm = jest.fn();
jest.mock('../../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: mockConfirm }) }));
jest.setTimeout(20_000);

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const STAFF = '00000000-0000-4000-8000-00000000000a';
const REQ = '00000000-0000-4000-8000-0000000000f1';
const TODAY = '2099-01-07';
const request = (extra: Record<string, unknown> = {}) => ({
    id: REQ, staffId: STAFF, staffName: 'Айгуль', from: '2099-01-10', to: '2099-01-12', comment: 'Свадьба', status: 'pending',
    createdAt: '2099-01-01T10:00:00Z', decidedAt: null, note: null, ...extra,
});

type Call = { endpoint: string; method: string; body: unknown; headers: Record<string, string> };
let calls: Call[] = [];
function mockApi(handler: (endpoint: string, method: string, body: unknown) => unknown) {
    api.mockImplementation(async (endpoint: string, options?: RequestInit) => {
        const method = options?.method ?? 'GET';
        const body = options?.body ? JSON.parse(String(options.body)) : undefined;
        calls.push({ endpoint, method, body, headers: (options?.headers ?? {}) as Record<string, string> });
        const result = handler(endpoint, method, body);
        if (result instanceof Error) throw result;
        return result as never;
    });
}
const httpError = (status: number, details: Record<string, unknown>) => Object.assign(new Error(String(details.message ?? 'x')), { status, details });
const writes = () => calls.filter((call) => call.method !== 'GET');
const renderWith = (node: React.ReactElement) => render(<QueryClientProvider client={createTestQueryClient()}>{node}</QueryClientProvider>);

beforeEach(() => {
    jest.clearAllMocks();
    calls = [];
    mockConfirm.mockResolvedValue(true);
});

describe('the master', () => {
    test('asks for days off as his own card, with the dates and the comment', async () => {
        let items: unknown[] = [];
        mockApi((endpoint, method) => {
            if (method === 'POST') { items = [request()]; return { ok: true, data: request() }; }
            return { ok: true, data: { today: TODAY, items } };
        });
        renderWith(<StaffTimeOffRequestsSection staffId={STAFF} />);
        fireEvent.press(await screen.findByTestId('time-off-ask', {}, { timeout: 5000 }));
        fireEvent.changeText(screen.getByTestId('time-off-comment'), ' Свадьба ');
        fireEvent.press(screen.getByTestId('time-off-send'));
        await waitFor(() => expect(writes()).toHaveLength(1));
        expect(writes()[0]).toMatchObject({ endpoint: '/api/staff/me/time-off-requests', body: { from: TODAY, to: TODAY, comment: 'Свадьба' } });
        expect(writes()[0].headers['x-kezek-staff-id']).toBe(STAFF);
        expect(await screen.findByText('Ждёт ответа', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText('Просьба отправлена: 07.01.2099')).toBeTruthy();
    });

    test('sees the owner\'s answer and withdraws a pending request', async () => {
        mockApi((_endpoint, method) => (method === 'POST' ? { ok: true, data: request({ status: 'cancelled' }) } : { ok: true, data: { today: TODAY, items: [
            request(), request({ id: 'r2', status: 'declined', note: 'Много записей' }),
        ] } }));
        renderWith(<StaffTimeOffRequestsSection staffId={STAFF} />);
        expect(await screen.findByText('Ответ руководителя: Много записей', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText('Не согласовано')).toBeTruthy();
        expect(screen.queryByTestId('time-off-withdraw-r2')).toBeNull();
        fireEvent.press(screen.getByTestId(`time-off-withdraw-${REQ}`));
        await waitFor(() => expect(writes()[0]?.endpoint).toBe(`/api/staff/me/time-off-requests/${REQ}/cancel`));
        expect(await screen.findByText('Просьба отозвана', {}, { timeout: 5000 })).toBeTruthy();
    });

    test('the server\'s refusal is shown in its words', async () => {
        mockApi((_endpoint, method) => (method === 'POST'
            ? httpError(409, { ok: false, error: 'time_off_request_overlap', message: 'На эти дни уже есть просьба, которая ждёт ответа.' })
            : { ok: true, data: { today: TODAY, items: [] } }));
        renderWith(<StaffTimeOffRequestsSection staffId={STAFF} />);
        fireEvent.press(await screen.findByTestId('time-off-ask', {}, { timeout: 5000 }));
        fireEvent.press(screen.getByTestId('time-off-send'));
        expect(await screen.findByText('На эти дни уже есть просьба, которая ждёт ответа.', {}, { timeout: 5000 })).toBeTruthy();
    });

    test('a server without the feature (503) hides the block', async () => {
        mockApi(() => httpError(503, { ok: false }));
        renderWith(<StaffTimeOffRequestsSection staffId={STAFF} />);
        await waitFor(() => expect(calls).toHaveLength(1));
        expect(screen.queryByTestId('staff-time-off-requests')).toBeNull();
        expect(screen.queryByText('Не удалось загрузить просьбы.')).toBeNull();
    });
});

describe('the owner', () => {
    const renderOwner = (onApproved = jest.fn(), onNotice = jest.fn()) => {
        renderWith(<TimeOffRequestsSection bizId="biz-1" timezone="Asia/Bishkek" onApproved={onApproved} onNotice={onNotice} />);
        return { onApproved, onNotice };
    };

    test('approves a request; the week is read again', async () => {
        let pending = [request()];
        mockApi((endpoint, method) => {
            if (method === 'POST') { pending = []; return { ok: true, data: { request: request({ status: 'approved' }), openBookings: 0 } }; }
            if (endpoint.startsWith('/api/bookings/to-decide')) return { ok: true, bookings: [], total: 0 };
            return { ok: true, data: { today: TODAY, items: pending } };
        });
        const { onApproved, onNotice } = renderOwner();
        expect(await screen.findByText('Просьбы о выходном (1)', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText('Свадьба')).toBeTruthy();
        fireEvent.press(screen.getByTestId(`time-off-approve-${REQ}`));
        await waitFor(() => expect(onNotice).toHaveBeenCalledWith('Айгуль: выходной согласован, 10.01.2099 – 12.01.2099'));
        expect(writes()[0]).toMatchObject({ endpoint: `/api/dashboard/schedule/time-off-requests/${REQ}`, body: { decision: 'approve' } });
        expect(onApproved).toHaveBeenCalled();
        await waitFor(() => expect(screen.queryByTestId('time-off-requests')).toBeNull());
    });

    test('bookings in the way are listed; «Закрыть и решить позже» approves with them', async () => {
        mockApi((endpoint, method, body) => {
            if (method === 'POST') {
                return (body as { closeWithBookings?: boolean }).closeWithBookings
                    ? { ok: true, data: { request: request({ status: 'approved' }), openBookings: 1 } }
                    : httpError(409, { ok: false, error: 'conflict', message: 'Есть записи', details: [{
                        id: 'bk1', start_at: '2099-01-11T05:00:00Z', end_at: '2099-01-11T06:00:00Z', client_name: 'Нурия', services: [],
                    }], total: 1 });
            }
            if (endpoint.startsWith('/api/bookings/to-decide')) return { ok: true, bookings: [], total: 0 };
            return { ok: true, data: { today: TODAY, items: [request()] } };
        });
        const { onNotice } = renderOwner();
        fireEvent.press(await screen.findByTestId(`time-off-approve-${REQ}`, {}, { timeout: 5000 }));
        expect(await screen.findByText('Нурия', { exact: false }, { timeout: 5000 })).toBeTruthy();
        fireEvent.press(screen.getByText('Закрыть и решить позже'));
        await waitFor(() => expect(onNotice).toHaveBeenCalledWith('Айгуль: выходной согласован. Записей решить позже: 1'));
        expect(writes()[1].body).toEqual({ decision: 'approve', closeWithBookings: true });
    });

    test('the day-off group rule asks first, then sets the absence over the rule', async () => {
        mockApi((endpoint, method, body) => {
            if (method === 'POST') {
                return (body as { confirmOverRule?: boolean }).confirmOverRule
                    ? { ok: true, data: { request: request({ status: 'approved' }), openBookings: 0 } }
                    : httpError(409, { ok: false, error: 'day_off_occupied', message: 'В эти дни уже отдыхает группа.' });
            }
            if (endpoint.startsWith('/api/bookings/to-decide')) return { ok: true, bookings: [], total: 0 };
            return { ok: true, data: { today: TODAY, items: [request()] } };
        });
        renderOwner();
        fireEvent.press(await screen.findByTestId(`time-off-approve-${REQ}`, {}, { timeout: 5000 }));
        await waitFor(() => expect(writes()).toHaveLength(2));
        expect(mockConfirm).toHaveBeenCalledTimes(1);
        expect(writes()[1].body).toEqual({ decision: 'approve', confirmOverRule: true });
    });

    test('declines with a comment to the master', async () => {
        mockApi((_endpoint, method) => (method === 'POST'
            ? { ok: true, data: { request: request({ status: 'declined' }), openBookings: 0 } }
            : { ok: true, data: { today: TODAY, items: [request()] } }));
        const { onNotice, onApproved } = renderOwner();
        fireEvent.press(await screen.findByTestId(`time-off-decline-${REQ}`, {}, { timeout: 5000 }));
        fireEvent.changeText(screen.getByLabelText('Комментарий мастеру (необязательно)'), 'Много записей');
        fireEvent.press(screen.getByTestId(`time-off-decline-confirm-${REQ}`));
        await waitFor(() => expect(onNotice).toHaveBeenCalledWith('Айгуль: просьба отклонена'));
        expect(writes()[0].body).toEqual({ decision: 'decline', note: 'Много записей' });
        expect(onApproved).not.toHaveBeenCalled();
    });

    test('nothing waiting, or no feature on the server, shows nothing', async () => {
        mockApi(() => httpError(503, { ok: false }));
        renderOwner();
        await waitFor(() => expect(calls).toHaveLength(1));
        expect(screen.queryByTestId('time-off-requests')).toBeNull();
        expect(screen.queryByText('Не удалось загрузить просьбы.')).toBeNull();
    });
});

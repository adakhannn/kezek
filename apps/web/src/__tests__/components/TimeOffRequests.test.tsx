/** @jest-environment jsdom */
/**
 * «Попросить выходной» on the site (schedule step 9): the owner's block under «Нужно решить» approves (bookings in the way with «Закрыть и
 * решить позже») or declines; the master asks and withdraws on «Моё расписание». A 503 hides both.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { LanguageProvider } from '@/app/_components/i18n/LanguageProvider';
import StaffTimeOffRequests from '@/app/staff/schedule/StaffTimeOffRequests';
import { TimeOffRequestsPanel } from '@/components/scheduling/TimeOffRequestsPanel';

jest.mock('@/app/staff/staffSelectionContext', () => ({ useSelectedStaffId: () => 'staff-1' }));

const REQ = '00000000-0000-4000-8000-0000000000f1';
const TODAY = '2099-01-07';
const request = (extra: Record<string, unknown> = {}) => ({
    id: REQ, staffId: 'staff-1', staffName: 'Айгуль', from: '2099-01-10', to: '2099-01-12', comment: 'Свадьба', status: 'pending',
    createdAt: '2099-01-01T10:00:00Z', decidedAt: null, note: null, ...extra,
});
const json = (status: number, body: unknown) => Promise.resolve({ ok: status < 400, status, json: async () => body });
type Call = { url: string; method: string; body: unknown };

function mockFetch(handler: (url: string, method: string, body: unknown) => Promise<unknown>) {
    const calls: Call[] = [];
    global.fetch = jest.fn().mockImplementation((url: string, init?: RequestInit) => {
        const method = init?.method ?? 'GET';
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ url: String(url), method, body });
        return handler(String(url), method, body);
    });
    return calls;
}

describe('time off requests', () => {
    const originalFetch = global.fetch;
    beforeEach(() => {
        document.cookie = 'kezek_lang=ru; path=/';
        localStorage.setItem('kezek_locale', 'ru');
    });
    afterEach(() => { global.fetch = originalFetch; });

    test('the owner approves over bookings with «Закрыть и решить позже»', async () => {
        const calls = mockFetch((_url, method, body) => {
            if (method === 'GET') return json(200, { ok: true, data: { today: TODAY, items: [request()] } });
            return (body as { closeWithBookings?: boolean }).closeWithBookings
                ? json(200, { ok: true, data: { request: request({ status: 'approved' }), openBookings: 1 } })
                : json(409, { ok: false, error: 'conflict', message: 'Есть записи', total: 1, details: [{
                    id: 'bk1', start_at: '2099-01-11T05:00:00Z', end_at: '2099-01-11T06:00:00Z', client_name: 'Нурия', services: [],
                }] });
        });
        const notify = jest.fn();
        const changed = jest.fn();
        render(<LanguageProvider><TimeOffRequestsPanel timezone="Asia/Bishkek" onChanged={changed} notify={notify} /></LanguageProvider>);
        expect(await screen.findByText('Просьбы о выходном (1)')).not.toBeNull();
        expect(screen.getByText('Свадьба')).not.toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Согласовать' }));
        expect(await screen.findByText(/Нурия/)).not.toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Закрыть и решить позже' }));
        await waitFor(() => expect(notify).toHaveBeenCalledWith('Айгуль: выходной согласован. Записей решить позже: 1'));
        expect(calls.filter((call) => call.method === 'POST').map((call) => call.body))
            .toEqual([{ decision: 'approve' }, { decision: 'approve', closeWithBookings: true }]);
        expect(changed).toHaveBeenCalled();
    });

    test('the owner declines with a comment; nothing else changes', async () => {
        const calls = mockFetch((_url, method) => (method === 'GET'
            ? json(200, { ok: true, data: { today: TODAY, items: [request()] } })
            : json(200, { ok: true, data: { request: request({ status: 'declined' }), openBookings: 0 } })));
        const notify = jest.fn();
        const changed = jest.fn();
        render(<LanguageProvider><TimeOffRequestsPanel onChanged={changed} notify={notify} /></LanguageProvider>);
        fireEvent.click(await screen.findByRole('button', { name: 'Отклонить' }));
        fireEvent.change(screen.getByLabelText('Комментарий мастеру (необязательно)'), { target: { value: 'Много записей' } });
        fireEvent.click(screen.getByRole('button', { name: 'Отклонить просьбу' }));
        await waitFor(() => expect(notify).toHaveBeenCalledWith('Айгуль: просьба отклонена'));
        expect(calls.find((call) => call.method === 'POST')).toMatchObject({ url: `/api/dashboard/schedule/time-off-requests/${REQ}`, body: { decision: 'decline', note: 'Много записей' } });
        expect(changed).not.toHaveBeenCalled();
    });

    test('the master asks for days and sees the answer; a pending request can be withdrawn', async () => {
        let items = [request({ id: 'r2', status: 'declined', note: 'Много записей' })];
        const calls = mockFetch((url, method) => {
            if (method === 'GET') return json(200, { ok: true, data: { today: TODAY, items } });
            if (url.endsWith('/cancel')) return json(200, { ok: true, data: request({ status: 'cancelled' }) });
            items = [request(), ...items];
            return json(200, { ok: true, data: request() });
        });
        render(<LanguageProvider><StaffTimeOffRequests /></LanguageProvider>);
        expect(await screen.findByText('Ответ руководителя: Много записей')).not.toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Попросить выходной' }));
        fireEvent.change(screen.getByLabelText('По'), { target: { value: '2099-01-09' } });
        fireEvent.click(screen.getByRole('button', { name: 'Отправить просьбу' }));
        expect(await screen.findByText(/Просьба отправлена/)).not.toBeNull();
        expect(calls.find((call) => call.method === 'POST')?.body).toEqual({ from: TODAY, to: '2099-01-09', comment: null });
        fireEvent.click(await screen.findByRole('button', { name: 'Отозвать' }));
        expect(await screen.findByText('Просьба отозвана')).not.toBeNull();
        expect(calls.some((call) => call.url === `/api/staff/me/time-off-requests/${REQ}/cancel`)).toBe(true);
    });

    test('a past day never reaches the server', async () => {
        const calls = mockFetch(() => json(200, { ok: true, data: { today: TODAY, items: [] } }));
        render(<LanguageProvider><StaffTimeOffRequests /></LanguageProvider>);
        fireEvent.click(await screen.findByRole('button', { name: 'Попросить выходной' }));
        fireEvent.change(screen.getByLabelText('С'), { target: { value: '2099-01-01' } });
        fireEvent.click(screen.getByRole('button', { name: 'Отправить просьбу' }));
        // The browser itself stops a date before `min`; the form checks again before sending.
        expect((screen.getByLabelText('С') as HTMLInputElement).validity.valid).toBe(false);
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(calls.filter((call) => call.method === 'POST')).toEqual([]);
    });

    test('a server without the feature (503) shows nothing', async () => {
        const calls = mockFetch(() => json(503, { ok: false }));
        const { container } = render(<LanguageProvider><StaffTimeOffRequests /><TimeOffRequestsPanel onChanged={jest.fn()} notify={jest.fn()} /></LanguageProvider>);
        await waitFor(() => expect(calls).toHaveLength(2));
        await waitFor(() => expect(container.querySelector('[data-testid="staff-time-off-requests"]')).toBeNull());
        expect(container.querySelector('[data-testid="time-off-requests"]')).toBeNull();
    });
});

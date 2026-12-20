import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { apiRequest } from '../../../lib/api';
import ManageReportsScreen from '../../../screens/manage/analytics/ManageReportsScreen';
import { clientKeyForRef } from '../../../screens/manage/clients/clientsData';
import { resetCurrentBusiness } from '../../../screens/manage/currentBusiness';
import { createTestQueryClient } from '../../testQueryClient';
import { reportsFixture } from './reportsFixture';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));

const mockNavigate = jest.fn();
const mockParams = { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' };
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn() }),
    useRoute: () => ({ params: mockParams }),
}));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;

const STAFF_LIST = {
    ok: true,
    data: {
        rows: [
            { id: 'st-1', full_name: 'Азамат', is_active: true, branch_id: 'br-1', branches: null },
            { id: 'st-2', full_name: 'Бакыт', is_active: true, branch_id: 'br-2', branches: null },
        ],
        pendingInvitationStaffIds: [],
        staffApplications: { pending: 0 },
        business: { name: 'Low Fade', city: null },
    },
};
const BRANCHES = { ok: true, data: [{ id: 'br-1', name: 'Центр' }, { id: 'br-2', name: 'Юг' }] };

function mockApi(reports: (endpoint: string) => unknown) {
    api.mockImplementation(async (endpoint: string) => {
        if (endpoint === '/me/current-business') return { ok: true };
        if (endpoint.startsWith('/api/dashboard/reports')) return reports(endpoint);
        if (endpoint === '/api/dashboard/branches/list') return BRANCHES;
        if (endpoint === '/api/dashboard/staff') return STAFF_LIST;
        return { ok: true };
    });
}

const reportCalls = () => api.mock.calls.map(([endpoint]) => endpoint).filter((endpoint) => endpoint.startsWith('/api/dashboard/reports'));

const renderScreen = () => render(
    <QueryClientProvider client={createTestQueryClient()}>
        <ManageReportsScreen />
    </QueryClientProvider>,
);

jest.setTimeout(20000);

beforeEach(() => {
    jest.clearAllMocks();
    resetCurrentBusiness();
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'queueMicrotask'] });
    // The device clock is months away from the business today (2026-12-13): presets must not read it.
    jest.setSystemTime(new Date('2027-03-05T08:00:00Z'));
});
afterEach(() => jest.useRealTimers());

describe('«Отчёты»', () => {
    test('all sections of an open plan, 30 days by default, filters and the load grid', async () => {
        mockApi(() => ({ ok: true, data: reportsFixture() }));
        renderScreen();

        expect(await screen.findByLabelText('Всего записей, 20', undefined, { timeout: 5000 })).toBeTruthy();
        // The first read asks for the server's default period, in the app language.
        expect(reportCalls()[0]).toBe('/api/dashboard/reports?locale=ru');
        expect(screen.getByText('Онлайн: 8 · Через кабинет: 10\nИсточник неизвестен для старых записей: 2')).toBeTruthy();
        expect(screen.getByLabelText(/^Не пришли, 2, Доля неявок: 14%/)).toBeTruthy();
        expect(screen.getByLabelText(/^Выручка салона, 15\s000 сом/)).toBeTruthy();
        expect(screen.getByText('Стрижка')).toBeTruthy();
        expect(screen.getByTestId('reports-staff-st-1')).toBeTruthy();
        // The load grid: Monday's 10:00 is the busiest cell, Sunday is empty.
        expect(screen.getByLabelText('Пн: 10:00 — 4')).toBeTruthy();
        expect(screen.getByLabelText('Вс: визитов нет')).toBeTruthy();
        expect(screen.getByTestId('reports-load-cell-1-10').props.style).toEqual(expect.arrayContaining([expect.objectContaining({ opacity: 1 })]));
        expect(screen.getByTestId('reports-load-cell-3-11').props.style).toEqual(expect.arrayContaining([expect.objectContaining({ opacity: expect.closeTo(0.6) })]));
        // Filters are open on this plan: branch and master pickers.
        expect(await screen.findByTestId('reports-branch')).toBeTruthy();
        expect(await screen.findByTestId('reports-master')).toBeTruthy();
        expect(screen.queryByTestId('reports-locked-money')).toBeNull();
    });

    test('presets come from the server today, filters change the request', async () => {
        mockApi(() => ({ ok: true, data: reportsFixture() }));
        renderScreen();
        await screen.findByLabelText('Всего записей, 20', undefined, { timeout: 5000 });

        fireEvent.press(screen.getByText('Прошлый месяц'));
        await waitFor(() => expect(reportCalls()).toContain('/api/dashboard/reports?from=2026-11-01&to=2026-11-30&locale=ru'));
        fireEvent.press(screen.getByText('Этот месяц'));
        await waitFor(() => expect(reportCalls()).toContain('/api/dashboard/reports?from=2026-12-01&to=2026-12-13&locale=ru'));
        fireEvent.press(await screen.findByText('Юг'));
        fireEvent.press(await screen.findByText('Бакыт'));
        await waitFor(() => expect(reportCalls()).toContain('/api/dashboard/reports?from=2026-12-01&to=2026-12-13&branchId=br-2&staffId=st-2&locale=ru'));
    });

    test('a lapsed client opens the client card without the phone in the route', async () => {
        mockApi(() => ({ ok: true, data: reportsFixture() }));
        renderScreen();
        fireEvent.press(await screen.findByTestId('reports-lapsed-p:+996555123456', { timeout: 5000 }));
        expect(mockNavigate).toHaveBeenCalledWith('ManageClientCard', expect.objectContaining({ bizId: 'biz-1', clientRef: expect.any(String) }));
        const { clientRef } = mockNavigate.mock.calls[0][1];
        expect(clientRef).not.toContain('996');
        expect(clientKeyForRef(clientRef)).toBe('p:+996555123456');
    });

    test('locked sections show a lock card with the way to the tariffs; filters are hidden', async () => {
        mockApi(() => ({ ok: true, data: reportsFixture({
            money: null, clients: null, services: null, staff: null, load: null,
            locked: ['money', 'clients', 'services', 'staff', 'load', 'filters'],
        }) }));
        renderScreen();

        expect(await screen.findByTestId('reports-locked-money', { timeout: 5000 })).toBeTruthy();
        for (const name of ['clients', 'services', 'staff', 'load', 'filters']) expect(screen.getByTestId(`reports-locked-${name}`)).toBeTruthy();
        expect(screen.getAllByText('Раздел входит в функцию «Полная аналитика».')).toHaveLength(3);
        expect(screen.getByText('Фильтры по филиалу и мастеру входят в функцию «Аналитика по филиалам и мастерам».')).toBeTruthy();
        expect(screen.queryByTestId('reports-branch')).toBeNull();
        expect(screen.queryByTestId('reports-master')).toBeNull();
        // Bookings stay on every plan.
        expect(screen.getByLabelText('Всего записей, 20')).toBeTruthy();
        expect(api).not.toHaveBeenCalledWith('/api/dashboard/staff', expect.anything());
        fireEvent.press(screen.getByTestId('reports-locked-money-plans'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageBilling', { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' });
    });

    test('an empty period is an empty state with a way to the bookings', async () => {
        const report = reportsFixture();
        mockApi(() => ({ ok: true, data: reportsFixture({
            bookings: { ...report.bookings, total: 0, done: 0, cancelled: 0, noShow: 0, upcoming: 0, notClosed: 0, online: 0, staffMade: 0, noShowRate: null, byDay: [] },
            money: { turnover: 0, visits: 0, avgCheck: null, byDay: [] },
        }) }));
        renderScreen();
        expect(await screen.findByText('За этот период визитов нет', undefined, { timeout: 5000 })).toBeTruthy();
        fireEvent.press(screen.getByText('Открыть записи'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageBookings', { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' });
    });

    test('a failed read or a wrong answer is an error with retry, never zeros', async () => {
        let calls = 0;
        mockApi(() => {
            calls += 1;
            return calls === 1 ? { ok: true, data: { period: {} } } : { ok: true, data: reportsFixture() };
        });
        renderScreen();
        expect(await screen.findByText('Не удалось загрузить отчёты', undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByLabelText(/Всего записей/)).toBeNull();
        fireEvent.press(screen.getByText('Повторить'));
        expect(await screen.findByLabelText('Всего записей, 20', undefined, { timeout: 5000 })).toBeTruthy();
    });

    test('loading shows a skeleton', async () => {
        mockApi(() => new Promise(() => undefined));
        renderScreen();
        expect(await screen.findByTestId('reports-loading', { timeout: 5000 })).toBeTruthy();
    });
});

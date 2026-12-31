/**
 * Client card step 1: the «Клиенты» list, one client's card and the entry points (booking details, sold
 * packages). The server endpoints are mocked by the contract (STEP1_CONTRACT).
 */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import { getDocumentAsync } from 'expo-document-picker';
import { File } from 'expo-file-system';

import { apiRequest } from '../../../lib/api';
import { supabase } from '../../../lib/supabase';
import ManageBookingDetailsScreen from '../../../screens/manage/bookings/ManageBookingDetailsScreen';
import ManageClientCardScreen from '../../../screens/manage/clients/ManageClientCardScreen';
import ManageClientsScreen from '../../../screens/manage/clients/ManageClientsScreen';
import { clientCardRef, clientKeyForRef } from '../../../screens/manage/clients/clientsData';
import { resetCurrentBusiness } from '../../../screens/manage/currentBusiness';
import ManageVisitPackagesScreen from '../../../screens/manage/visitPackages/ManageVisitPackagesScreen';
import { holdDate } from '../../heldDate';
import { createTestQueryClient } from '../../testQueryClient';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../lib/webLinks', () => ({ openWebAsCurrentUser: jest.fn(async () => undefined) }));

const mockNavigate = jest.fn();
let mockParams: Record<string, unknown> = {};
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn() }),
    useRoute: () => ({ params: mockParams }),
}));
const mockShowToast = jest.fn();
jest.mock('../../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: jest.fn(async () => true) }) }));
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

// The visits are of 2026, the package is good until 31 December.
holdDate('2026-12-12T06:00:00Z');

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const rpc = supabase.rpc as jest.Mock;
const BASE = { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' };

type Handler = (endpoint: string, body: Record<string, unknown>) => unknown;
function mockApi(handler: Handler) {
    api.mockImplementation(async (endpoint: string, options?: RequestInit) => {
        if (endpoint === '/me/current-business') return { ok: true };
        return handler(endpoint, options?.body ? JSON.parse(String(options.body)) : {});
    });
}
const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status, details: { ok: false, error: 'x' } });

const renderScreen = (Screen: React.ComponentType) => render(
    <QueryClientProvider client={createTestQueryClient()}>
        <Screen />
    </QueryClientProvider>,
);

jest.setTimeout(20000);

beforeEach(() => {
    jest.clearAllMocks();
    resetCurrentBusiness();
    mockParams = { ...BASE };
});

const item = (patch: Record<string, unknown>) => ({
    key: 'a:u-1', kind: 'account', name: 'Айпери', phone: '+996555123456', email: null, firstVisitAt: '2026-01-10T06:00:00Z',
    lastVisitAt: '2026-11-27T13:00:00Z', visits: 5, noShows: 0, cancellations: 1, spent: 4500, activePackages: 1, ...patch,
});

describe('«Клиенты» list', () => {
    test('rows: name or «Без имени», phone, «Гость», last visit, visits, spent; a row opens the card by reference', async () => {
        mockApi((endpoint) => endpoint === '/api/dashboard/clients' ? {
            ok: true, total: 2, items: [item({}), item({ key: 'p:+996700111222', kind: 'guest', name: null, phone: '+996700111222', lastVisitAt: null, visits: 0, spent: 0 })],
        } : { ok: true });
        renderScreen(ManageClientsScreen);

        expect(await screen.findByText('Айпери', undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText('Без имени')).toBeTruthy();
        expect(screen.getByText('Гость')).toBeTruthy();
        expect(screen.getByText(/Последний визит: 27 нояб\. · 5 визитов/)).toBeTruthy();
        expect(screen.getByText(/Визитов пока не было$/)).toBeTruthy();
        expect(screen.queryByText('0 сом')).toBeNull();
        expect(screen.getByText('4 500 сом')).toBeTruthy();
        expect(screen.getByText('Всего клиентов: 2')).toBeTruthy();
        expect(api).toHaveBeenCalledWith('/api/dashboard/clients', expect.objectContaining({ method: 'POST' }));

        fireEvent.press(screen.getByTestId('client-row-1'));
        const [route, params] = mockNavigate.mock.calls[0];
        expect(route).toBe('ManageClientCard');
        // The phone of a guest is never a route param.
        expect(JSON.stringify(params)).not.toContain('700111222');
        expect(clientKeyForRef(params.clientRef)).toBe('p:+996700111222');
    });

    test('search is debounced and starts on page 1; sort goes to the server; pages', async () => {
        const bodies: Record<string, unknown>[] = [];
        mockApi((endpoint, body) => {
            if (endpoint !== '/api/dashboard/clients') return { ok: true };
            bodies.push(body);
            return { ok: true, total: 45, items: [item({})] };
        });
        renderScreen(ManageClientsScreen);
        expect(await screen.findByText('Страница 1 из 2', undefined, { timeout: 5000 })).toBeTruthy();

        fireEvent.press(screen.getByTestId('clients-next'));
        await waitFor(() => expect(bodies.at(-1)).toMatchObject({ offset: 30 }));

        fireEvent.press(screen.getByText('Потрачено'));
        await waitFor(() => expect(bodies.at(-1)).toMatchObject({ sort: 'spent', offset: 0 }));

        fireEvent.changeText(screen.getByTestId('clients-search'), '0555');
        await waitFor(() => expect(bodies.at(-1)).toMatchObject({ search: '0555', sort: 'spent', offset: 0 }), { timeout: 3000 });
        expect(bodies.filter((body) => body.search === '0').length).toBe(0);
    });

    test('empty business: «Клиенты появятся после первых записей» with a way to the bookings', async () => {
        mockApi(() => ({ ok: true, total: 0, items: [] }));
        renderScreen(ManageClientsScreen);
        expect(await screen.findByText('Клиенты появятся после первых записей', undefined, { timeout: 5000 })).toBeTruthy();
        fireEvent.press(screen.getByText('Открыть записи'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageBookings', BASE);
    });

    test('403: no access; a network failure: retry', async () => {
        mockApi(() => { throw httpError(403); });
        const first = renderScreen(ManageClientsScreen);
        expect(await screen.findByText('Нет доступа к клиентам этого бизнеса', undefined, { timeout: 5000 })).toBeTruthy();
        first.unmount();

        let calls = 0;
        mockApi(() => {
            calls += 1;
            if (calls === 1) throw new Error('Network request failed');
            return { ok: true, total: 1, items: [item({})] };
        });
        renderScreen(ManageClientsScreen);
        expect(await screen.findByText('Не удалось загрузить клиентов', undefined, { timeout: 5000 })).toBeTruthy();
        fireEvent.press(screen.getByText('Повторить'));
        expect(await screen.findByText('Айпери', undefined, { timeout: 5000 })).toBeTruthy();
    });
});

const visit = (patch: Record<string, unknown>) => ({
    bookingId: 'b-1', startAt: '2026-11-27T13:00:00Z', endAt: '2026-11-27T14:00:00Z', status: 'paid', branchName: 'Центр', staffName: 'Азамат',
    services: ['Стрижка'], amount: 1200, paidByPackage: false, rating: 5, shiftNote: 'Короткий фейд', ...patch,
});
const card = (patch: Record<string, unknown> = {}) => ({
    ok: true,
    timezone: 'Asia/Bishkek',
    client: { key: 'a:u-1', kind: 'account', name: 'Айпери', phone: '+996555123456', email: 'aiperi@example.com', firstVisitAt: '2026-01-10T06:00:00Z' },
    summary: { lastVisitAt: '2026-11-27T13:00:00Z', visits: 5, noShows: 1, cancellations: 2, spent: 7300, favoriteStaffName: 'Азамат', favoriteServiceName: 'Стрижка' },
    upcoming: [visit({ bookingId: 'b-up', startAt: '2030-01-05T05:00:00Z', status: 'confirmed', amount: null, rating: null, shiftNote: null })],
    history: [
        visit({}),
        visit({ bookingId: 'b-2', status: 'paid', amount: null, paidByPackage: true, rating: null, shiftNote: null }),
        visit({ bookingId: 'b-3', status: 'no_show', amount: null, rating: null, shiftNote: null }),
    ],
    historyTotal: 3,
    packages: [{ id: 'pk-1', planName: '5 визитов', remaining: 3, total: 5, validUntil: '2026-12-31' }],
    ...patch,
});

describe('client card', () => {
    const openCard = (key = 'a:u-1') => { mockParams = { ...BASE, clientRef: clientCardRef(key) }; };

    test('header, summary, packages, upcoming and history with the standard statuses', async () => {
        openCard();
        const bodies: Record<string, unknown>[] = [];
        mockApi((endpoint, body) => { bodies.push(body); return card(); });
        renderScreen(ManageClientCardScreen);

        expect(await screen.findByText('Айпери', undefined, { timeout: 5000 })).toBeTruthy();
        expect(bodies[0]).toEqual({ bizId: 'biz-1', key: 'a:u-1', historyLimit: 50, historyOffset: 0 });
        expect(screen.getByText('С аккаунтом')).toBeTruthy();
        expect(screen.getByText('Клиент с 10 янв.')).toBeTruthy();
        expect(screen.getByText('aiperi@example.com')).toBeTruthy();
        expect(screen.getByText('+996 555 123 456')).toBeTruthy();
        expect(screen.getByTestId('client-card-spent').props.accessibilityLabel).toBe('Потрачено, 7 300 сом');
        expect(screen.getByText('Любимый мастер')).toBeTruthy();
        expect(screen.getByText('Осталось 3 из 5, до 31 дек.')).toBeTruthy();
        // Upcoming visits are separate and show no money.
        expect(screen.getByText(/5 янв\. 2030 • 11:00/)).toBeTruthy();
        expect(screen.getByText('Подтверждено')).toBeTruthy();
        // History: date in the business zone, branch and master, amount or «—» and «пакет», stars, note.
        expect(screen.getAllByText(/27 нояб\. • 19:00\sЦентр · Азамат/).length).toBe(3);
        expect(screen.getByText(/1\s200 сом\sОценка: ★★★★★\sЧто делали: Короткий фейд/)).toBeTruthy();
        expect(screen.getByText(/— · пакет/)).toBeTruthy();
        expect(screen.getAllByText('Выполнено').length).toBe(2);
        expect(screen.getByText('Не пришёл')).toBeTruthy();
        expect(screen.queryByText(/Оплачено/)).toBeNull();
        expect(screen.getByText('Визиты без записи (внесённые только строкой смены) в историю не попадают.')).toBeTruthy();
        expect(screen.queryByTestId('client-card-more')).toBeNull();
    });

    test('«Показать ещё» loads the next history page with the canonical key of the server', async () => {
        // A guest phone that is an account's confirmed phone: the server answers with a:<user>.
        openCard('p:+996555123456');
        const offsets: unknown[] = [];
        const keys: unknown[] = [];
        mockApi((_endpoint, body) => {
            offsets.push(body.historyOffset);
            keys.push(body.key);
            return body.historyOffset === 0
                ? card({ history: [visit({})], historyTotal: 2 })
                : card({ history: [visit({}), visit({ bookingId: 'b-older', startAt: '2026-10-01T05:00:00Z', services: ['Борода'] })], historyTotal: 3 });
        });
        renderScreen(ManageClientCardScreen);
        fireEvent.press(await screen.findByTestId('client-card-more', undefined, { timeout: 5000 }));
        expect(await screen.findByText('Борода', undefined, { timeout: 5000 })).toBeTruthy();
        expect(offsets).toEqual([0, 1]);
        expect(keys).toEqual(['p:+996555123456', 'a:u-1']);
        // The repeated visit is shown once.
        expect(screen.getAllByTestId('client-visit-b-1')).toHaveLength(1);
        expect(screen.queryByTestId('client-card-more')).toBeNull();
    });

    test('a guest with only a future booking: «Гость», «Визитов пока не было»', async () => {
        openCard('p:+996700111222');
        mockApi(() => card({
            client: { key: 'p:+996700111222', kind: 'guest', name: null, phone: '+996700111222', email: null, firstVisitAt: '2030-01-05T05:00:00Z' },
            summary: { lastVisitAt: null, visits: 0, noShows: 0, cancellations: 0, spent: 0, favoriteStaffName: null, favoriteServiceName: null },
            history: [], historyTotal: 0, packages: [],
        }));
        renderScreen(ManageClientCardScreen);
        expect(await screen.findByText('Визитов пока не было', undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText('Без имени')).toBeTruthy();
        expect(screen.getByText('Гость')).toBeTruthy();
        expect(screen.getByTestId('client-card-upcoming')).toBeTruthy();
        expect(screen.queryByTestId('client-card-packages')).toBeNull();
    });

    test('«Продать пакет»: the card\'s business becomes current, the package is sold to the account and the card is read again', async () => {
        openCard();
        let cards = 0;
        const sales: Record<string, unknown>[] = [];
        api.mockImplementation(async (endpoint: string, options?: RequestInit) => {
            if (endpoint === '/api/dashboard/clients/card') { cards += 1; return card({ packageSale: 'ready', packages: [] }); }
            if (endpoint === '/api/dashboard/visit-package-plans') return { ok: true, data: { plans: [{ id: 'plan-1', name_ru: '5 стрижек', name_ky: null, name_en: null, visit_count: 5, validity_days: 30, discount_type: 'percent', discount_value: 0, price: 4000, branch_ids: null, service_id: null, is_active: true }] } };
            if (endpoint === '/api/dashboard/branches/list') return { ok: true, data: [{ id: 'br-1', name: 'Центр' }] };
            if (endpoint === '/api/dashboard/clients/u-1/visit-packages') { sales.push(JSON.parse(String(options?.body))); return { ok: true, data: { package: { id: 'pk-2' } } }; }
            return { ok: true, data: {} };
        });
        renderScreen(ManageClientCardScreen);
        expect(await screen.findByText('Активных пакетов нет.', undefined, { timeout: 5000 })).toBeTruthy();

        fireEvent.press(screen.getByText('Продать пакет'));
        fireEvent.press(await screen.findByTestId('sell-plan-plan-1', undefined, { timeout: 5000 }));
        expect(api).toHaveBeenCalledWith('/me/current-business', expect.objectContaining({ body: JSON.stringify({ bizId: 'biz-1' }) }));
        await waitFor(() => expect(screen.getByTestId('sell-confirm').props.accessibilityState?.disabled).toBeFalsy());
        fireEvent.press(screen.getByTestId('sell-confirm'));
        await waitFor(() => expect(sales).toHaveLength(1), { timeout: 5000 });
        expect(sales[0]).toMatchObject({ plan_id: 'plan-1', expected_price: 4000, client_phone: '+996555123456' });
        await waitFor(() => expect(cards).toBe(2), { timeout: 5000 });
    });

    test('a guest: why there is no sale; nothing on sale or an older server: no section', async () => {
        openCard('p:+996700111222');
        mockApi(() => card({ packageSale: 'account_needed', packages: [], client: { key: 'p:+996700111222', kind: 'guest', name: 'Азиз', phone: '+996700111222', email: null, firstVisitAt: null } }));
        const guest = renderScreen(ManageClientCardScreen);
        expect(await screen.findByText(/Пакет визитов продают клиенту с аккаунтом/, undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByText('Продать пакет')).toBeNull();
        guest.unmount();

        openCard();
        mockApi(() => card({ packages: [] }));
        renderScreen(ManageClientCardScreen);
        expect(await screen.findByText('Айпери', undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByText('Активные пакеты')).toBeNull();
    });

    test('403 shows no client data; 404 «Клиент не найден»; a network failure retries', async () => {
        openCard();
        mockApi(() => { throw httpError(403); });
        const forbidden = renderScreen(ManageClientCardScreen);
        expect(await screen.findByText('Нет доступа к этому клиенту', undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByText('Айпери')).toBeNull();
        forbidden.unmount();

        mockApi(() => { throw httpError(404); });
        const missing = renderScreen(ManageClientCardScreen);
        expect(await screen.findByText('Клиент не найден', undefined, { timeout: 5000 })).toBeTruthy();
        missing.unmount();

        let calls = 0;
        mockApi(() => {
            calls += 1;
            if (calls === 1) throw new Error('Network request failed');
            return card();
        });
        renderScreen(ManageClientCardScreen);
        expect(await screen.findByText('Не удалось загрузить карточку', undefined, { timeout: 5000 })).toBeTruthy();
        fireEvent.press(screen.getByText('Повторить'));
        expect(await screen.findByText('Айпери', undefined, { timeout: 5000 })).toBeTruthy();
    });

    test('offline with a cached card: the card stays, marked «Нет сети» with the time of the data', async () => {
        openCard();
        mockApi(() => card());
        const network = jest.requireMock('expo-network') as { useNetworkState: jest.Mock };
        network.useNetworkState.mockReturnValue({ isConnected: false, isInternetReachable: false, type: 'NONE' });
        try {
            renderScreen(ManageClientCardScreen);
            expect(await screen.findByText('Айпери', undefined, { timeout: 5000 })).toBeTruthy();
            expect(screen.getByText('Нет сети')).toBeTruthy();
            expect(screen.getByText(/^Данные на /)).toBeTruthy();
        } finally {
            network.useNetworkState.mockReturnValue({ isConnected: true, isInternetReachable: true, type: 'WIFI' });
        }
    });

    test('an unknown reference (the app was restarted) is a not-found card, with no request', async () => {
        mockParams = { ...BASE, clientRef: 'gone' };
        mockApi(() => card());
        renderScreen(ManageClientCardScreen);
        expect(await screen.findByText('Клиент не найден')).toBeTruthy();
        expect(api).not.toHaveBeenCalledWith('/api/dashboard/clients/card', expect.anything());
    });
});

describe('entry points', () => {
    const bookingRow = (patch: Record<string, unknown>) => ({
        id: 'b-12345678', status: 'paid', start_at: '2020-01-01T05:00:00Z', end_at: '2020-01-01T05:30:00Z', branch_id: null,
        staff_id: 's-1', client_id: null, client_name: 'Айбек', client_phone: null, service: { name_ru: 'Стрижка', name_ky: null, name_en: null },
        staff_name: 'Азамат', booking_services: [], ...patch,
    });

    test('booking details → «Карточка клиента» for a guest with a phone, by reference', async () => {
        mockParams = { ...BASE, bookingId: 'b-12345678' };
        mockApi(() => ({ ok: true }));
        rpc.mockResolvedValue({ data: { total: 1, rows: [bookingRow({ client_phone: '0555 12-34-56' })] }, error: null });
        renderScreen(ManageBookingDetailsScreen);

        fireEvent.press(await screen.findByTestId('manage-booking-client-card', undefined, { timeout: 5000 }));
        const [route, params] = mockNavigate.mock.calls[0];
        expect(route).toBe('ManageClientCard');
        expect(JSON.stringify(params)).not.toContain('555');
        expect(clientKeyForRef(params.clientRef)).toBe('p:+996555123456');
    });

    test('booking details: a guest without a phone gets a disabled entry with the reason', async () => {
        mockParams = { ...BASE, bookingId: 'b-12345678' };
        mockApi(() => ({ ok: true }));
        rpc.mockResolvedValue({ data: { total: 1, rows: [bookingRow({})] }, error: null });
        renderScreen(ManageBookingDetailsScreen);

        const entry = await screen.findByTestId('manage-booking-client-card', undefined, { timeout: 5000 });
        expect(entry.props.accessibilityState).toMatchObject({ disabled: true });
        expect(screen.getByText('Нет телефона — карточку не собрать')).toBeTruthy();
        fireEvent.press(entry);
        expect(mockNavigate).not.toHaveBeenCalled();
    });

    test('a sold package opens its client\'s card; a deleted client has none', async () => {
        mockApi((endpoint) => {
            if (endpoint.startsWith('/api/dashboard/visit-packages')) {
                return { ok: true, data: { packages: [
                    { id: 'pkg-1', client_id: 'c-1', client_name: 'Айпери', plan_id: 'p-1', remaining_visits: 3, valid_until: '2026-12-31', purchased_at: '2026-12-01T06:00:00Z', plan_name_ru: '5 визитов', plan_name_ky: null, plan_name_en: null, plan_visit_count: 5 },
                    { id: 'pkg-2', client_id: null, client_name: null, plan_id: 'p-1', remaining_visits: 3, valid_until: '2026-12-31', purchased_at: '2026-12-01T06:00:00Z', plan_name_ru: '5 визитов', plan_name_ky: null, plan_name_en: null, plan_visit_count: 5 },
                ] } };
            }
            if (endpoint === '/api/dashboard/branches/list') return { ok: true, data: [] };
            return { ok: true, data: { plans: [] } };
        });
        renderScreen(ManageVisitPackagesScreen);
        fireEvent.press(await screen.findByText('Проданные пакеты', undefined, { timeout: 5000 }));

        fireEvent.press(await screen.findByTestId('sold-open-card-pkg-1', undefined, { timeout: 5000 }));
        const [route, params] = mockNavigate.mock.calls[0];
        expect(route).toBe('ManageClientCard');
        expect(clientKeyForRef(params.clientRef)).toBe('a:c-1');
        mockNavigate.mockClear();
        fireEvent.press(screen.getByTestId('sold-open-card-pkg-2'));
        expect(mockNavigate).not.toHaveBeenCalled();
    });
});

describe('«Добавить клиента»', () => {
    const row = { ok: true, total: 1, added: 0, existing: 0, duplicates: 0, invalid: 0, team: 0 };
    const sent: Record<string, unknown>[] = [];
    let lists = 0;
    const serve = (answer: () => unknown) => {
        sent.length = 0;
        lists = 0;
        mockApi((endpoint, body) => {
            if (endpoint !== '/api/dashboard/clients/import') { lists += 1; return { ok: true, total: 0, items: [] }; }
            sent.push(body);
            return answer();
        });
    };
    const open = async () => {
        renderScreen(ManageClientsScreen);
        fireEvent.press(await screen.findByTestId('clients-add', undefined, { timeout: 5000 }));
        await screen.findByTestId('client-add-name');
    };
    const fill = (name: string, phone: string) => {
        fireEvent.changeText(screen.getByTestId('client-add-name'), name);
        fireEvent.changeText(screen.getByTestId('client-add-phone'), phone);
        fireEvent.press(screen.getByTestId('client-add-submit'));
    };

    test('a name and a full number are asked first; a new client opens as a card and the list is read again', async () => {
        serve(() => ({ ...row, added: 1 }));
        await open();
        fill('', '555123456');
        expect(await screen.findByText('Укажите имя клиента.')).toBeTruthy();
        fill('Айпери', '55512');
        expect(await screen.findByText('Укажите номер полностью, например 555 123 456.')).toBeTruthy();
        expect(sent).toEqual([]);

        fill('Айпери', '555123456');
        await waitFor(() => expect(mockNavigate).toHaveBeenCalledTimes(1));
        expect(sent).toEqual([{ bizId: 'biz-1', rows: [{ name: 'Айпери', phone: '+996555123456' }], apply: true }]);
        const [route, params] = mockNavigate.mock.calls[0];
        expect(route).toBe('ManageClientCard');
        expect(JSON.stringify(params)).not.toContain('555');
        expect(clientKeyForRef(params.clientRef)).toBe('p:+996555123456');
        await waitFor(() => expect(lists).toBeGreaterThan(1));
    });

    test('a known number offers its card; the team\'s number and a refusal are explained', async () => {
        serve(() => ({ ...row, existing: 1 }));
        await open();
        fill('Айпери', '555123456');
        fireEvent.press(await screen.findByTestId('client-add-open'));
        expect(clientKeyForRef(mockNavigate.mock.calls[0][1].clientRef)).toBe('p:+996555123456');

        serve(() => ({ ...row, team: 1 }));
        fireEvent.press(screen.getByTestId('clients-add'));
        fill('Айгуль', '555123456');
        expect(await screen.findByText('Это номер владельца или сотрудника. В «Клиенты» его не добавляют.')).toBeTruthy();
        serve(() => { throw httpError(403); });
        fireEvent.press(screen.getByTestId('client-add-submit'));
        expect(await screen.findByText('Нет доступа к клиентам этого бизнеса.')).toBeTruthy();
    });
});

describe('«Загрузить из файла»', () => {
    const csv = 'Имя;Телефон\nАйпери;0555 100 200\nБез номера;\n';
    const withFile = (text: string) => {
        const remove = jest.fn();
        (getDocumentAsync as jest.Mock).mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file:///cache/c.csv', name: 'clients.csv', size: 60 }] });
        (File as unknown as jest.Mock).mockImplementationOnce(() => ({ bytes: async () => new Uint8Array(Buffer.from(text, 'utf8')), delete: remove }));
        return remove;
    };
    const imports: Record<string, unknown>[] = [];
    const serve = (answer: (apply: unknown) => unknown = () => ({ ok: true, total: 1, added: 1, existing: 0, duplicates: 0, invalid: 0, team: 0 })) => {
        imports.length = 0;
        mockApi((endpoint, body) => {
            if (endpoint !== '/api/dashboard/clients/import') return { ok: true, total: 0, items: [] };
            imports.push(body);
            return answer(body.apply);
        });
    };
    const open = async () => {
        renderScreen(ManageClientsScreen);
        fireEvent.press(await screen.findByTestId('clients-import', undefined, { timeout: 5000 }));
        fireEvent.press(await screen.findByTestId('clients-import-choose'));
    };

    test('counts first, adds after the confirmation, and leaves no copy of the file', async () => {
        const remove = withFile(csv);
        serve();
        await open();
        expect(await screen.findByText('Добавить клиентов: 1')).toBeTruthy();
        expect(screen.getByText(/Не прочитали телефон в строках: 3\./)).toBeTruthy();
        expect(screen.getByText('Айпери')).toBeTruthy();
        expect(remove).toHaveBeenCalledTimes(1);
        expect(imports).toEqual([{ bizId: 'biz-1', rows: [{ name: 'Айпери', phone: '+996555100200' }], apply: false }]);

        fireEvent.press(screen.getByTestId('clients-import-apply'));
        expect(await screen.findByText(/Добавлено клиентов: 1\./)).toBeTruthy();
        expect(imports[1]).toMatchObject({ apply: true });
    });

    test('a workbook, a closed picker and a refused load are explained; nothing is added', async () => {
        withFile('PK\u0003\u0004');
        serve(() => { throw httpError(403); });
        await open();
        expect(await screen.findByText('Это файл Excel. Сохраните его как CSV и выберите снова.')).toBeTruthy();
        expect(imports).toEqual([]);

        fireEvent.press(screen.getByTestId('clients-import-choose'));
        await waitFor(() => expect(getDocumentAsync).toHaveBeenCalledTimes(2));
        await waitFor(() => expect(screen.getByTestId('clients-import-choose').props.accessibilityState?.disabled).toBeFalsy());
        expect(imports).toEqual([]);

        withFile(csv);
        fireEvent.press(screen.getByTestId('clients-import-choose'));
        expect(await screen.findByText('Нет доступа к клиентам этого бизнеса.')).toBeTruthy();
        expect(screen.queryByTestId('clients-import-apply')).toBeNull();
    });
});

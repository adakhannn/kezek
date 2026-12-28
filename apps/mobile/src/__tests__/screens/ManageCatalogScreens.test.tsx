import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { onlineManager, QueryClientProvider } from '@tanstack/react-query';

import { apiRequest } from '../../lib/api';
import { supabase } from '../../lib/supabase';
import BranchesScreen from '../../screens/manage/catalog/BranchesScreen';
import BusinessSettingsScreen from '../../screens/manage/catalog/BusinessSettingsScreen';
import ServiceEditScreen from '../../screens/manage/catalog/ServiceEditScreen';
import ServicesScreen from '../../screens/manage/catalog/ServicesScreen';
import { createTestQueryClient } from '../testQueryClient';

jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../screens/manage/currentBusiness', () => ({ ensureCurrentBusiness: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../../lib/supabase', () => ({ supabase: { from: jest.fn(), auth: { getSession: jest.fn(async () => ({ data: { session: null } })) } } }));

const mockConfirm = jest.fn();
const mockShowToast = jest.fn();
jest.mock('../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: mockConfirm }) }));
jest.mock('../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const navigation = { navigate: jest.fn(), goBack: jest.fn() };
const params = { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' };

const overview = {
    services: [
        { name_ru: 'Стрижка', name_ky: null, name_en: null, duration_min: 45, price_from: 500, price_to: 700, active: true, branch_ids: ['b1', 'b2'], first_id: 's1' },
        { name_ru: 'Борода', name_ky: null, name_en: null, duration_min: 30, price_from: 300, price_to: 300, active: false, branch_ids: ['b2'], first_id: 's2' },
    ],
    branches: [{ id: 'b1', name: 'Центр' }, { id: 'b2', name: 'Юг' }],
    bizName: 'Low Fade',
    bizCity: null,
};

function renderWith(node: React.ReactElement, client = createTestQueryClient()) {
    return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

// The screens get navigation/route from the stack; the tests pass the parts they use.
const props = (routeParams: Record<string, unknown>) => ({ navigation, route: { key: 'k', name: 'x', params: routeParams } }) as any; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Working masters of the business, as the form of a new service reads them. */
function staffAnswers(result: { data: unknown; error: unknown }) {
    const builder: Record<string, unknown> = {};
    for (const method of ['select', 'eq']) builder[method] = jest.fn(() => builder);
    builder.order = jest.fn(async () => result);
    (supabase.from as jest.Mock).mockReturnValue(builder);
}

beforeEach(() => {
    jest.clearAllMocks();
    mockConfirm.mockResolvedValue(true);
    staffAnswers({ data: [], error: null });
});

describe('a read that cannot start or fails', () => {
    afterEach(() => onlineManager.setOnline(true));

    test('opened without a connection the lists and the forms say so instead of crashing; the connection brings them', async () => {
        onlineManager.setOnline(false);
        api.mockRejectedValue(new TypeError('Network request failed'));
        const list = renderWith(<ServicesScreen {...props(params)} />);
        expect(await screen.findByText('Не удалось загрузить данные')).toBeTruthy();
        api.mockResolvedValue({ ok: true, data: overview });
        act(() => onlineManager.setOnline(true));
        expect(await screen.findByText('Стрижка')).toBeTruthy();
        list.unmount();

        onlineManager.setOnline(false);
        api.mockRejectedValue(new TypeError('Network request failed'));
        for (const node of [<ServiceEditScreen {...props(params)} />, <BranchesScreen {...props(params)} />, <BusinessSettingsScreen {...props(params)} />]) {
            const view = renderWith(node);
            expect(await screen.findByText('Не удалось загрузить данные')).toBeTruthy();
            view.unmount();
        }
    });

    test('a form that is being filled in stays when a later read of it fails; a list says so', async () => {
        const client = createTestQueryClient();
        api.mockResolvedValue({ ok: true, data: overview });
        const form = renderWith(<ServiceEditScreen {...props(params)} />, client);
        fireEvent.changeText(await screen.findByTestId('service-name-ru'), 'Укладка');
        api.mockRejectedValue(new Error('synthetic'));
        await act(async () => { await client.refetchQueries(); });
        expect(screen.getByDisplayValue('Укладка')).toBeTruthy();
        form.unmount();

        renderWith(<ServicesScreen {...props(params)} />, client);
        expect(await screen.findByText('Не удалось загрузить данные')).toBeTruthy();
    });
});

describe('ServicesScreen (/dashboard/services)', () => {
    test('one filled price is the price, none is no sum', async () => {
        const [cut, beard] = overview.services;
        api.mockResolvedValue({ ok: true, data: { ...overview, services: [{ ...cut, price_from: 0, price_to: 700 }, { ...beard, price_from: 0, price_to: 0 }] } });
        renderWith(<ServicesScreen {...props(params)} />);
        expect(await screen.findByText('45 мин · 700 сом')).toBeTruthy();
        expect(screen.getByText('30 мин')).toBeTruthy();
    });

    test('lists the grouped services with branches, status and price; filters by branch', async () => {
        api.mockResolvedValue({ ok: true, data: overview });
        renderWith(<ServicesScreen {...props(params)} />);
        expect(await screen.findByText('Стрижка')).toBeTruthy();
        // One row per service: duration and price in the subtitle, branches on the meta line.
        expect(screen.getByText('Центр, Юг')).toBeTruthy();
        expect(screen.getByText('Активна')).toBeTruthy();
        expect(screen.getByText('Скрыта')).toBeTruthy();
        expect(screen.getByText('45 мин · 500–700 сом')).toBeTruthy();
        expect(api).toHaveBeenCalledWith('/dashboard/services', undefined);

        fireEvent.press(screen.getByTestId('services-filter-b2'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/dashboard/services?branch=b2', undefined));
    });

    test('delete asks first; a service with history is switched off, as the website says', async () => {
        api.mockImplementation(async (endpoint: string) => (endpoint.endsWith('/delete')
            ? { ok: true, archived: true }
            : { ok: true, data: overview }));
        renderWith(<ServicesScreen {...props(params)} />);
        fireEvent.press(await screen.findByLabelText('Удалить: Стрижка'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/services/s1/delete', { method: 'POST' }));
        expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Удалить услугу?', variant: 'danger' }));
        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(expect.stringContaining('не удалена, а выключена'), 'success'));
    });

    test('a refused delete with bookings shows the counts', async () => {
        api.mockImplementation(async (endpoint: string) => {
            if (endpoint.endsWith('/delete')) {
                throw Object.assign(new Error('Есть брони'), {
                    status: 400,
                    details: { ok: false, error: 'HAS_BOOKINGS', message: 'Есть брони', details: { total: 2, active: 2, cancelled: 0, bookings: [] } },
                });
            }
            return { ok: true, data: overview };
        });
        renderWith(<ServicesScreen {...props(params)} />);
        fireEvent.press(await screen.findByLabelText('Удалить: Борода'));
        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(expect.stringContaining('Всего записей: 2'), 'error'));
    });
});

describe('«Типовые услуги» on an empty services list (audit P15б)', () => {
    const empty = { ...overview, services: [] };
    const categories = (result: { data: unknown; error: unknown }) => {
        const builder: Record<string, jest.Mock> = {};
        for (const method of ['select', 'eq']) builder[method] = jest.fn(() => builder);
        builder.maybeSingle = jest.fn(async () => result);
        (supabase.from as jest.Mock).mockReturnValue(builder);
    };
    const created = () => api.mock.calls.filter(([path]) => path === '/services/create').map(([, init]) => JSON.parse((init as RequestInit).body as string));

    test('the ticked ones of the business category are created switched off in every branch, then the list is read again', async () => {
        categories({ data: { categories: ['massazh'] }, error: null });
        api.mockImplementation(async (endpoint: string) => (endpoint === '/services/create'
            ? { ok: true, data: { id: 'new' } }
            : { ok: true, data: created().length === 3 ? overview : empty }));
        renderWith(<ServicesScreen {...props(params)} />);

        expect(await screen.findByText('Типовые услуги')).toBeTruthy();
        fireEvent.press(screen.getByTestId('service-template-back'));
        const add = screen.getByTestId('service-templates-add');
        expect(screen.getByText('Добавить отмеченные (3)')).toBeTruthy();
        fireEvent.press(add);
        // A second tap at once does not start a second run.
        fireEvent.press(add);

        expect(await screen.findByText('Стрижка')).toBeTruthy();
        expect(created()).toHaveLength(3);
        expect(created()[0]).toEqual({
            name_ru: 'Классический массаж', name_ky: 'Классикалык массаж', name_en: 'Classic massage',
            duration_min: 60, price_from: 1000, price_to: 1500, active: false, branch_ids: ['b1', 'b2'],
        });
        expect(created().map((body) => body.name_ru)).not.toContain('Массаж спины');
        expect(screen.queryByTestId('service-templates')).toBeNull();
    });

    test('a refusal stops the run, says why, and what was added is not offered again', async () => {
        categories({ data: { categories: ['massazh'] }, error: null });
        api.mockImplementation(async (endpoint: string) => {
            if (endpoint !== '/services/create') return { ok: true, data: empty };
            if (created().length < 2) return { ok: true, data: { id: 'new' } };
            throw Object.assign(new Error('Нет доступа'), { status: 403, details: { ok: false, error: 'forbidden', message: 'Нет доступа' } });
        });
        renderWith(<ServicesScreen {...props(params)} />);
        fireEvent.press(await screen.findByTestId('service-templates-add'));

        expect(await screen.findByText('Нет доступа')).toBeTruthy();
        await waitFor(() => expect(screen.getByText('Добавить отмеченные (3)')).toBeTruthy());
        expect(created()).toHaveLength(2);
        expect(screen.queryByTestId('service-template-classic')).toBeNull();
        expect(mockShowToast).toHaveBeenCalledWith('Нет доступа', 'error');
    });

    test.each([
        ['a category without templates', { data: { categories: ['tatu'] }, error: null }],
        ['categories that could not be read', { data: null, error: { message: 'boom' } }],
    ])('%s: only the usual empty list', async (_name, result) => {
        categories(result);
        api.mockResolvedValue({ ok: true, data: empty });
        renderWith(<ServicesScreen {...props(params)} />);
        expect(await screen.findByTestId('services-empty-add')).toBeTruthy();
        await waitFor(() => expect(supabase.from).toHaveBeenCalledWith('businesses'));
        expect(screen.queryByTestId('service-templates')).toBeNull();
    });

    test('a business with services is not offered them', async () => {
        categories({ data: { categories: ['massazh'] }, error: null });
        api.mockResolvedValue({ ok: true, data: overview });
        renderWith(<ServicesScreen {...props(params)} />);
        expect(await screen.findByText('Стрижка')).toBeTruthy();
        expect(supabase.from).not.toHaveBeenCalled();
    });
});

describe('ServiceEditScreen (/dashboard/services/new)', () => {
    test('shows the website validation, then creates the service with the chosen branches', async () => {
        api.mockImplementation(async (endpoint: string) => (endpoint === '/services/create' ? { ok: true, data: { id: 'new' } } : { ok: true, data: overview }));
        renderWith(<ServiceEditScreen {...props(params)} />);
        fireEvent.press(await screen.findByText('Сохранить'));
        expect(await screen.findByText('Проверьте выделенные поля')).toBeTruthy();
        expect(screen.getByText('Впишите название услуги.')).toBeTruthy();
        expect(screen.getByText('Выберите хотя бы один филиал')).toBeTruthy();

        fireEvent.changeText(screen.getByTestId('service-name-ru'), 'Укладка');
        fireEvent.press(screen.getByTestId('service-branch-b1'));
        // The masters ranking's specialty (docs/RATINGS_V2.md §3) is under «Дополнительно», as in the website's ServiceForm.
        expect(screen.queryByText('Барбер')).toBeNull();
        fireEvent.press(screen.getByTestId('service-more'));
        fireEvent.press(screen.getByText('Барбер'));
        fireEvent.press(screen.getByText('Сохранить'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/services/create', expect.objectContaining({ method: 'POST' })));
        const body = JSON.parse((api.mock.calls.find(([e]) => e === '/services/create')![1] as RequestInit).body as string);
        expect(body).toEqual({
            name_ru: 'Укладка', name_ky: null, name_en: null, duration_min: 60, price_from: 0, price_to: 0, active: true, branch_ids: ['b1'], specialty: 'barber',
        });
        await waitFor(() => expect(navigation.goBack).toHaveBeenCalled());
    });
});

describe('BranchesScreen (/dashboard/branches)', () => {
    test('shows usage and the limit notice; no add button over the limit', async () => {
        api.mockResolvedValue({ ok: true, data: {
            branches: [{ id: 'b1', name: 'Центр', address: 'Чуй 1', is_active: true }],
            branchLimit: 1, isSuperAdmin: false, canManageBranches: true, canCreateBranch: false,
            businessSlug: 'low-fade', businessName: 'Low Fade',
            businessContacts: { contact_phone: null, contact_whatsapp: null, contact_email: null, website_url: null },
        } });
        renderWith(<BranchesScreen {...props(params)} />);
        expect(await screen.findByText('Использовано филиалов: 1 из 1')).toBeTruthy();
        expect(screen.getByText('Лимит филиалов достигнут')).toBeTruthy();
        expect(screen.queryByText('Добавить филиал')).toBeNull();
        // The address is the row's subtitle.
        expect(screen.getByText('Чуй 1')).toBeTruthy();
    });
});

describe('BusinessSettingsScreen (/dashboard/settings)', () => {
    test('a manager gets the page\'s no-access notice', async () => {
        api.mockRejectedValue(Object.assign(new Error('forbidden'), { status: 403, details: { ok: false, error: 'forbidden' } }));
        renderWith(<BusinessSettingsScreen {...props(params)} />);
        expect(await screen.findByText('Нет доступа')).toBeTruthy();
    });

    test('queue settings that could not be read: an error with a retry, nothing to save, then the form', async () => {
        const settings = { contact_phone: null, contact_whatsapp: null, contact_email: null, website_url: null, tz: 'Asia/Bishkek' };
        const queue = { mode: 'staff', max_waiting: 5, max_wait_min: 120, call_timeout_min: 5, join_radius_m: 500, requires_shift: true };
        let walkIn: unknown = null;
        // The card «Кто может отменять записи клиентов» reads its own route: without its answer it shows a second «Повторить».
        api.mockImplementation(async (endpoint: string) => (endpoint.endsWith('/booking-cancel-setting')
            ? { ok: true, cancel_by: 'managers', can_edit: true }
            : { ok: true, data: { ...settings, walk_in_queue: walkIn } }));
        renderWith(<BusinessSettingsScreen {...props(params)} />);
        expect(await screen.findByText('Не удалось загрузить настройки очереди')).toBeTruthy();
        expect(screen.queryByTestId('queue-settings-save')).toBeNull();
        walkIn = queue;
        fireEvent.press(screen.getByText('Повторить'));
        expect(await screen.findByTestId('settings-walk-in-queue')).toBeTruthy();
        expect(screen.queryByText('Не удалось загрузить настройки очереди')).toBeNull();
    });

    test('a business without a phone: the owner\'s own number and the same one for WhatsApp take a press each', async () => {
        const settings = { contact_phone: null, contact_whatsapp: null, contact_email: null, website_url: null, tz: 'Asia/Bishkek' };
        api.mockResolvedValue({ ok: true, data: settings });
        const profile: Record<string, unknown> = { maybeSingle: jest.fn(async () => ({ data: { phone: '+996555000111' }, error: null })) };
        for (const method of ['select', 'eq']) profile[method] = jest.fn(() => profile);
        (supabase.from as jest.Mock).mockReturnValue(profile);
        (supabase.auth.getSession as jest.Mock).mockResolvedValueOnce({ data: { session: { user: { id: 'owner' } } } });
        renderWith(<BusinessSettingsScreen {...props(params)} />);
        const mine = await screen.findByText('Указать мой номер: +996 555 000 111');
        // Nothing to repeat yet.
        expect(screen.queryByText('Тот же номер')).toBeNull();
        fireEvent.press(mine);
        expect(screen.getByTestId('settings-contact_phone').props.value).toBe('555 000 111');
        expect(screen.queryByTestId('settings-contact_phone-offer')).toBeNull();
        fireEvent.press(screen.getByText('Тот же номер'));
        expect(screen.getByTestId('settings-contact_whatsapp').props.value).toBe('555 000 111');
        expect(screen.queryByText('Тот же номер')).toBeNull();
    });

    test('the owner saves the contacts; the time zone save stays off until it changes', async () => {
        const settings = { contact_phone: '+996555000111', contact_whatsapp: null, contact_email: null, website_url: null, tz: 'Asia/Bishkek' };
        api.mockImplementation(async (_endpoint: string, init?: RequestInit) => (init?.method === 'POST'
            ? { ok: true, data: { ...settings, contact_email: 'hi@example.com' } }
            : { ok: true, data: settings }));
        renderWith(<BusinessSettingsScreen {...props(params)} />);
        expect(await screen.findByDisplayValue('555 000 111')).toBeTruthy();
        fireEvent.changeText(screen.getByTestId('settings-contact_email'), 'hi@example.com');
        fireEvent.press(screen.getByText('Сохранить контакты'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/dashboard/contact-settings', expect.objectContaining({ method: 'POST' })));
        const body = JSON.parse((api.mock.calls.find(([, i]) => (i as RequestInit | undefined)?.method === 'POST')![1] as RequestInit).body as string);
        expect(body).toEqual({ contact_phone: '+996555000111', contact_whatsapp: '', contact_email: 'hi@example.com', website_url: '' });
        expect(await screen.findByText('Публичные контакты сохранены')).toBeTruthy();
    });
});

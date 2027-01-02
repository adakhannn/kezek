import React from 'react';
import { Linking } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { apiRequest } from '../../lib/api';
import { supabase } from '../../lib/supabase';
import { NavigationSessionProvider } from '../../navigation/NavigationSessionContext';
import BusinessApplyScreen from '../../screens/apply/BusinessApplyScreen';
import RoleApplicationScreen from '../../screens/apply/RoleApplicationScreen';
import RoleApplyScreen from '../../screens/apply/RoleApplyScreen';
import {
    PROPOSE_CATEGORY_VALUE,
    applicationBusinessName,
    businessApplicationProblems,
    applicationRetryMinutes,
    businessApplicationErrorKey,
    roleApplicationError,
    selectApplicationPhone,
    EMPTY_BUSINESS_APPLICATION,
    EMPTY_EVIDENCE,
} from '../../screens/apply/applicationModel';
import { createTestQueryClient } from '../testQueryClient';

const mockNavigate = jest.fn();
let mockRouteParams: Record<string, unknown> = {};

let mockOnFocus: (() => void) | null = null;
jest.mock('@react-navigation/native', () => ({
    useFocusEffect: (effect: () => void) => {
        mockOnFocus = effect;
        jest.requireActual('react').useEffect(effect, [effect]);
    },
    useNavigation: () => ({ navigate: mockNavigate, popTo: mockNavigate, goBack: jest.fn() }),
    useRoute: () => ({ params: mockRouteParams }),
}));

jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));

const mockedApi = apiRequest as jest.Mock;

const PENDING = {
    id: 'app-1',
    status: 'pending',
    created_at: '2026-11-20T09:00:00.000Z',
    reviewed_at: null,
    business_name: 'Salon Aru',
    category: 'beauty',
    rejection_reason: null,
    business: null,
};
const mockedSupabase = supabase as unknown as { auth: { getUser: jest.Mock }; from: jest.Mock };

function renderSignedIn(element: React.ReactElement, hasSession = true) {
    return render(
        <QueryClientProvider client={createTestQueryClient()}>
            <NavigationSessionProvider value={{ session: null, hasSession }}>{element}</NavigationSessionProvider>
        </QueryClientProvider>,
    );
}

/** A Supabase query builder answering `result` whatever the filters. */
function builder(result: unknown) {
    const chain: Record<string, jest.Mock> = {};
    for (const method of ['select', 'eq', 'order', 'in', 'neq', 'gte', 'lt']) chain[method] = jest.fn(() => chain);
    chain.maybeSingle = jest.fn().mockResolvedValue(result);
    (chain as unknown as { then: unknown }).then = (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve);
    return chain;
}

describe('application rules (web business apply / role apply)', () => {
    test('prefill phone: profile, account, metadata, then a confirmed WhatsApp number', () => {
        expect(selectApplicationPhone({ profilePhone: ' ', accountPhone: '+996111' })).toBe('+996111');
        expect(selectApplicationPhone({ whatsAppPhone: '+996222', whatsAppVerified: false })).toBe('');
        expect(selectApplicationPhone({ whatsAppPhone: '+996222', whatsAppVerified: true })).toBe('+996222');
    });

    test('what is missing is said under its own field; the comment and the links may stay empty', () => {
        const form = { ...EMPTY_BUSINESS_APPLICATION, contact_name: 'Aida', phone: '+996555000111', business_name: 'Salon' };
        expect(businessApplicationProblems(form, 'beauty', '')).toEqual({});
        expect(businessApplicationProblems(EMPTY_BUSINESS_APPLICATION, '', '')).toEqual({
            business_name: 'parity.apply.problem.businessName',
            category: 'parity.apply.problem.category',
            contact_name: 'parity.apply.problem.contactName',
            phone: 'parity.apply.problem.phone',
        });
        expect(businessApplicationProblems({ ...form, phone: '+996555' }, 'beauty', '')).toEqual({ phone: 'ui.phone.invalid' });
        expect(businessApplicationProblems({ ...form, phone: '+7701' }, 'beauty', '')).toEqual({ phone: 'ui.phone.invalidForeign' });
        expect(businessApplicationProblems(form, PROPOSE_CATEGORY_VALUE, ' ')).toEqual({ category: 'parity.apply.error.proposedCategoryRequired' });
    });

    test('API error codes', () => {
        expect(businessApplicationErrorKey({ details: { code: 'business_exists' } })).toBe('parity.apply.error.businessExists');
        expect(businessApplicationErrorKey(new Error('x'))).toBe('parity.apply.error.submit');
        expect(businessApplicationErrorKey({ details: { code: 'rate_limited' } })).toBe('parity.apply.error.rateLimited');
        expect(businessApplicationErrorKey({ details: { code: 'payload_too_large' } })).toBe('parity.apply.error.payloadTooLarge');
    });

    test('rate_limited waits are whole minutes from retryAfter, then Retry-After, then 1', () => {
        expect(applicationRetryMinutes({ details: { code: 'rate_limited', retryAfter: 125 } })).toBe(3);
        expect(applicationRetryMinutes({ details: { code: 'rate_limited' }, response: new Response(null, { status: 429, headers: { 'Retry-After': '3600' } }) })).toBe(60);
        expect(applicationRetryMinutes({ details: { code: 'rate_limited', retryAfter: 'soon' } })).toBe(1);
        expect(applicationRetryMinutes(new Error('x'))).toBe(1);
    });

    test('owner applications need a detailed note or a link', () => {
        expect(roleApplicationError({ mode: 'owner', bizId: '', message: '', evidence: EMPTY_EVIDENCE })).toBe('parity.roleApply.form.errors.selectBusiness');
        expect(roleApplicationError({ mode: 'owner', bizId: 'b', message: 'short', evidence: EMPTY_EVIDENCE })).toBe('parity.roleApply.form.errors.ownerEvidence');
        expect(roleApplicationError({ mode: 'owner', bizId: 'b', message: '', evidence: { ...EMPTY_EVIDENCE, instagram: 'https://i' } })).toBeNull();
        expect(roleApplicationError({ mode: 'staff', bizId: 'b', message: '', evidence: EMPTY_EVIDENCE })).toBeNull();
        expect(applicationBusinessName({ id: '1', biz_id: 'b1', requested_role: 'staff', status: 'pending', created_at: '', businesses: [{ name: 'Aru', slug: null }] })).toBe('Aru');
    });
});

describe('BusinessApplyScreen', () => {
    beforeEach(() => {
        mockNavigate.mockReset();
        mockedApi.mockReset();
        mockedApi.mockResolvedValue({ ok: true, id: 'app-1' });
        mockedSupabase.auth.getUser.mockResolvedValue({
            data: { user: { id: 'u1', email: 'owner@mail.kg', phone: null, user_metadata: {} } },
            error: null,
        });
        mockedSupabase.from.mockImplementation((table: string) => {
            if (table === 'categories') return builder({ data: [{ slug: 'beauty', name_ru: 'Красота' }], error: null });
            if (table === 'profiles') return builder({ data: { full_name: 'Aida', phone: '+996555000111' }, error: null });
            return builder({ data: [], error: null });
        });
    });

    test('signed out: says why an account is needed and opens the sign-in', () => {
        renderSignedIn(<BusinessApplyScreen />, false);
        expect(screen.getByText(/^Войдите в Kelchi, чтобы заявка и бизнес были в вашем аккаунте/)).toBeTruthy();
        fireEvent.press(screen.getByText('Войти и продолжить'));
        expect(mockNavigate).toHaveBeenCalledWith('Auth', { screen: 'SignIn' });
    });

    test('«Что Kelchi даёт бизнесу» opens the page of the website in the language of the app', () => {
        const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
        renderSignedIn(<BusinessApplyScreen />, false);
        fireEvent.press(screen.getByText('Что Kelchi даёт бизнесу'));
        expect(openURL).toHaveBeenCalledWith(expect.stringMatching(/\/business\?lang=ru$/));
        openURL.mockRestore();
    });

    test('asks four things, says what is missing under each and sends the application', async () => {
        renderSignedIn(<BusinessApplyScreen />);

        expect(await screen.findByDisplayValue('Aida', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByTestId('apply-phone').props.value).toBe('555 000 111');
        // The rest is folded.
        expect(screen.queryByLabelText('Instagram')).toBeNull();
        fireEvent.press(screen.getByText('Отправить заявку'));
        expect(screen.getByText('Введите название бизнеса.')).toBeTruthy();
        expect(screen.getByText('Выберите вид услуг.')).toBeTruthy();
        expect(mockedApi).not.toHaveBeenCalledWith('/business-applications', expect.objectContaining({ method: 'POST' }));

        fireEvent.changeText(screen.getByTestId('apply-business-name'), ' Salon Aru ');
        fireEvent.press(screen.getByTestId('category-beauty'));
        expect(screen.queryByText('Введите название бизнеса.')).toBeNull();
        expect(screen.queryByText('Выберите вид услуг.')).toBeNull();
        fireEvent.press(screen.getByText('Отправить заявку'));

        await waitFor(() => expect(mockedApi).toHaveBeenCalledWith('/business-applications', expect.objectContaining({ method: 'POST' })));
        const post = mockedApi.mock.calls.find(([, init]) => init?.method === 'POST');
        expect(JSON.parse(post?.[1].body as string)).toEqual({
            contact_name: 'Aida', phone: '+996555000111', business_name: 'Salon Aru', category: 'beauty', website: '',
            comment: '', instagram: '', two_gis: '', google_maps: '', yandex_maps: '',
        });
        // What happens next replaces the form: the answer, Telegram and what to prepare.
        expect(await screen.findByText('Заявка отправлена')).toBeTruthy();
        expect(screen.getByText(/^Salon Aru · Красота · Отправлена /)).toBeTruthy();
        expect(screen.getByText('Пока ждёте, подготовьте')).toBeTruthy();
        expect(screen.queryByText('Отправить заявку')).toBeNull();
        fireEvent.press(screen.getByTestId('application-connect-telegram'));
        expect(mockNavigate).toHaveBeenCalledWith('Main', { screen: 'Cabinet', params: { screen: 'Profile' } });
    });

    test('under review: what and when was sent, without the form; the decision is read on coming back', async () => {
        mockedApi.mockResolvedValue({ ok: true, application: PENDING });
        mockedSupabase.from.mockImplementation((table: string) => builder({
            data: table === 'categories' ? [{ slug: 'beauty', name_ru: 'Красота' }] : { full_name: 'Aida', telegram_id: 5, telegram_verified: true },
            error: null,
        }));
        renderSignedIn(<BusinessApplyScreen />);

        expect(await screen.findByText('Заявка на рассмотрении', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText(/^Salon Aru · Красота · Отправлена 20 ноября 2026/)).toBeTruthy();
        expect(screen.getByText('Решение придёт вам в Telegram.')).toBeTruthy();
        expect(screen.queryByTestId('application-connect-telegram')).toBeNull();
        expect(screen.queryByText('Отправить заявку')).toBeNull();

        mockedApi.mockResolvedValue({ ok: true, application: { ...PENDING, status: 'approved' } });
        act(() => mockOnFocus?.());
        expect(await screen.findByText('Бизнес подключён')).toBeTruthy();
    });

    test('approved: «Открыть кабинет» reloads the roles and opens the Business tab', async () => {
        mockedApi.mockResolvedValue({ ok: true, application: { ...PENDING, status: 'approved', business: { id: 'biz-1', slug: 'aru' } } });
        const client = createTestQueryClient();
        const invalidate = jest.spyOn(client, 'invalidateQueries');
        render(
            <QueryClientProvider client={client}>
                <NavigationSessionProvider value={{ session: null, hasSession: true }}><BusinessApplyScreen /></NavigationSessionProvider>
            </QueryClientProvider>,
        );

        expect(await screen.findByText('Бизнес подключён', {}, { timeout: 5000 })).toBeTruthy();
        fireEvent.press(screen.getByText('Открыть кабинет'));

        await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('Main', { screen: 'Dashboard' }));
        expect(invalidate).toHaveBeenCalledWith({ queryKey: ['user-role'] });
    });

    test('approved: one more business can be applied for, with an empty form (B-146)', async () => {
        mockedApi.mockResolvedValue({ ok: true, application: { ...PENDING, status: 'approved' } });
        renderSignedIn(<BusinessApplyScreen />);

        fireEvent.press(await screen.findByText('Подключить ещё один бизнес', {}, { timeout: 5000 }));
        expect(await screen.findByText('Отправить заявку')).toBeTruthy();
        expect(screen.queryByDisplayValue(PENDING.business_name)).toBeNull();
    });

    test('declined: the reason, then the form with what was sent before', async () => {
        mockedApi.mockResolvedValue({ ok: true, application: { ...PENDING, category: 'Груминг', status: 'rejected', rejection_reason: 'Нет ссылки на салон' } });
        renderSignedIn(<BusinessApplyScreen />);

        expect(await screen.findByText('Заявка отклонена', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText('Причина: Нет ссылки на салон')).toBeTruthy();
        expect(screen.queryByText('Отправить заявку')).toBeNull();

        fireEvent.press(screen.getByText('Подать новую заявку'));
        expect(await screen.findByText('Отправить заявку')).toBeTruthy();
        expect(screen.getByTestId('apply-business-name').props.value).toBe('Salon Aru');
        // Not one of the list: the person's own words are kept.
        expect(screen.getByTestId('proposed-category-input').props.value).toBe('Груминг');
        fireEvent.press(screen.getByTestId('apply-more'));
        expect(screen.getByLabelText('Instagram').props.keyboardType).toBe('default');
    });

    test('status load error: retry loads it again', async () => {
        mockedApi
            .mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValue({ ok: true, application: PENDING });
        renderSignedIn(<BusinessApplyScreen />);

        expect(await screen.findByText('Не удалось загрузить статус заявки', {}, { timeout: 5000 })).toBeTruthy();
        fireEvent.press(screen.getByText('Повторить'));
        expect(await screen.findByText('Заявка на рассмотрении', {}, { timeout: 5000 })).toBeTruthy();
    });

    test('shows the text of the server code', async () => {
        mockedApi.mockImplementation(async (_endpoint: string, init?: RequestInit) => {
            if (init?.method !== 'POST') return { ok: true, application: null };
            throw Object.assign(new Error('x'), { details: { ok: false, code: 'pending_duplicate' } });
        });
        renderSignedIn(<BusinessApplyScreen />);

        await screen.findByDisplayValue('Aida', {}, { timeout: 5000 });
        fireEvent.changeText(screen.getByTestId('apply-business-name'), 'Salon Aru');
        fireEvent.press(screen.getByTestId(`category-${PROPOSE_CATEGORY_VALUE}`));
        fireEvent.changeText(screen.getByTestId('proposed-category-input'), 'Груминг');
        fireEvent.press(screen.getByText('Отправить заявку'));

        expect(await screen.findByText('Такая заявка уже ожидает рассмотрения.')).toBeTruthy();
        const post = mockedApi.mock.calls.find(([, init]) => init?.method === 'POST');
        expect(JSON.parse(post?.[1].body as string).category).toBe('Груминг');
    });
});

describe('Role applications', () => {
    beforeEach(() => {
        mockNavigate.mockReset();
        mockedApi.mockReset();
        mockedSupabase.auth.getUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
        mockedSupabase.from.mockImplementation(() => builder({ data: { full_name: 'Aida' }, error: null }));
    });

    test('the chooser opens the owner or staff form', () => {
        renderSignedIn(<RoleApplyScreen />);
        fireEvent.press(screen.getByTestId('role-apply-staff'));
        expect(mockNavigate).toHaveBeenCalledWith('RoleApplication', { mode: 'staff' });
    });

    test('staff: finds a business, sends the application and withdraws a pending one', async () => {
        mockRouteParams = { mode: 'staff' };
        mockedApi.mockImplementation(async (endpoint: string, init?: RequestInit) => {
            if (endpoint.startsWith('/businesses/search')) return { ok: true, items: [{ id: 'biz-1', name: 'Salon Aru', slug: 'aru' }] };
            if (endpoint.startsWith('/business-role-applications?')) {
                return { ok: true, items: [{ id: 'app-9', biz_id: 'biz-0', requested_role: 'staff', status: 'pending', created_at: '2026-11-20T10:00:00Z', businesses: { name: 'Old Salon', slug: null } }] };
            }
            if (init?.method === 'DELETE') return { ok: true };
            return { ok: true, id: 'app-10' };
        });
        renderSignedIn(<RoleApplicationScreen />);

        expect(await screen.findByText(/Old Salon/)).toBeTruthy();
        fireEvent.changeText(screen.getByTestId('business-search-input'), 'Sal');
        fireEvent.press(await screen.findByTestId('business-option-biz-1'));
        fireEvent.press(screen.getByText('Отправить заявку'));

        await waitFor(() => expect(mockedApi).toHaveBeenCalledWith('/business-role-applications', expect.objectContaining({ method: 'POST' })));
        const post = mockedApi.mock.calls.find(([endpoint, init]) => endpoint === '/business-role-applications' && init?.method === 'POST');
        expect(JSON.parse(post?.[1].body as string)).toEqual({ biz_id: 'biz-1', requested_role: 'staff', message: '', evidence_links: EMPTY_EVIDENCE });
        expect(await screen.findByText('Заявка сотрудника отправлена в Salon Aru.')).toBeTruthy();

        fireEvent.press(screen.getByText('Отозвать'));
        await waitFor(() => expect(mockedApi).toHaveBeenCalledWith('/business-role-applications/app-9', { method: 'DELETE' }));
    });

    test('owner: refused without a detailed note or link', async () => {
        mockRouteParams = { mode: 'owner' };
        mockedApi.mockImplementation(async (endpoint: string) => {
            if (endpoint.startsWith('/businesses/search')) return { ok: true, items: [{ id: 'biz-1', name: 'Salon Aru', slug: null }] };
            if (endpoint.startsWith('/business-role-applications?')) return { ok: true, items: [] };
            return { ok: true };
        });
        renderSignedIn(<RoleApplicationScreen />);

        fireEvent.changeText(screen.getByTestId('business-search-input'), 'Salon');
        fireEvent.press(await screen.findByTestId('business-option-biz-1'));
        fireEvent.press(screen.getByText('Отправить заявку'));

        expect(await screen.findByText('Для заявки владельца добавьте подробное пояснение или хотя бы одну подтверждающую ссылку.')).toBeTruthy();
        expect(mockedApi).not.toHaveBeenCalledWith('/business-role-applications', expect.objectContaining({ method: 'POST' }));
    });
});

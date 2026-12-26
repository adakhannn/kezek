/**
 * «Для кого» (docs/AUDIENCE_SPLIT.md) on the client screens and in the owner forms: the chosen side
 * filters the catalog, the business page and the booking services; the owner sets who the salon and
 * a service are for.
 */
import React from 'react';
import { fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import type { ClientAudience } from '@shared-client/audience';

import { apiRequest } from '../../lib/api';
import { supabase } from '../../lib/supabase';
import { useBookingStep2Services } from '../../screens/booking/useBookingStep2Services';
import { BusinessPageContent } from '../../screens/business/BusinessScreen';
import { businessAudienceView, type BusinessPageData } from '../../screens/business/businessPageModel';
import HomeScreen from '../../screens/HomeScreen';
import BusinessSettingsScreen from '../../screens/manage/catalog/BusinessSettingsScreen';
import ServiceEditScreen from '../../screens/manage/catalog/ServiceEditScreen';
import { buildServicePayload, NEW_SERVICE_FORM } from '../../screens/manage/catalog/serviceForm';
import { nearbyEndpoint } from '../../screens/map/branchMapBridge';
import { createTestQueryClient } from '../testQueryClient';

let mockAudience: ClientAudience | null = null;
const mockChoose = jest.fn();

jest.mock('../../contexts/AudienceContext', () => ({
    useAudience: () => ({ audience: mockAudience, choose: mockChoose, saveFailed: false, ready: true }),
}));
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }),
    useRoute: () => ({ params: { slug: 'salon' } }),
}));
jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../lib/analytics', () => ({ trackMobileEvent: jest.fn() }));
jest.mock('../../hooks/useNetworkStatus', () => ({ useNetworkStatus: () => ({ isOffline: false }) }));
jest.mock('../../screens/manage/currentBusiness', () => ({ ensureCurrentBusiness: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
jest.setTimeout(30000);

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;

function withQuery(node: React.ReactElement) {
    return <QueryClientProvider client={createTestQueryClient()}>{node}</QueryClientProvider>;
}

/** A supabase query chain that answers `result` whatever filters are applied. */
function chain(result: unknown) {
    const query: Record<string, unknown> = {};
    for (const name of ['select', 'eq', 'in', 'order', 'gte', 'lt']) query[name] = jest.fn(() => query);
    query.maybeSingle = jest.fn(() => Promise.resolve(result));
    query.then = (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) =>
        Promise.resolve(result).then(resolve, reject);
    return query;
}

const props = (routeParams: Record<string, unknown>) =>
    ({ navigation: { navigate: jest.fn(), goBack: jest.fn() }, route: { key: 'k', name: 'x', params: routeParams } }) as any; // eslint-disable-line @typescript-eslint/no-explicit-any

const service = (id: string, name: string, audience: 'women' | 'men' | 'all') =>
    ({ id, name_ru: name, duration_min: 30, price_from: 500, price_to: 500, branch_id: 'br-1', audience });

function page(businessAudience: 'women' | 'men' | 'all', services: ReturnType<typeof service>[]): BusinessPageData {
    return {
        business: { id: 'biz-1', slug: 'salon', name: 'Salon', address: null, phones: null, review_avg: null, review_count: 0, audience: businessAudience },
        branches: [{ id: 'br-1', name: 'Центр', address: null, review_avg: null, review_count: 0, directory_links: null, inherit_business_contacts: true }],
        services,
        staff: [],
        promotions: [],
    };
}

beforeEach(() => {
    jest.clearAllMocks();
    mockAudience = null;
});

describe('client side', () => {
    test('businessAudienceView: the side plus everyone; the salon side when nothing is left', () => {
        const services = [service('s1', 'Маникюр', 'women'), service('s2', 'Стрижка', 'all'), service('s3', 'Борода', 'men')];
        expect(businessAudienceView({ audience: 'all' }, services, null)).toEqual({ services, salonSide: null, showSwitch: true });
        expect(businessAudienceView({ audience: 'all' }, services, 'men').services.map((s) => s.id)).toEqual(['s2', 's3']);
        const barber = [service('b1', 'Борода', 'men')];
        expect(businessAudienceView({ audience: 'men' }, barber, 'women')).toEqual({ services: [], salonSide: 'men', showSwitch: true });
        expect(businessAudienceView({ audience: 'all' }, [service('x', 'Стрижка', 'all')], 'women').showSwitch).toBe(false);
    });

    test('the business page lists the chosen side only, and a salon for men shows the hint', () => {
        mockAudience = 'men';
        const view = render(withQuery(
            <BusinessPageContent
                data={page('all', [service('s1', 'Маникюр', 'women'), service('s3', 'Борода', 'men')])}
                onChooseTime={jest.fn()}
                onOpenMap={jest.fn()}
            />,
        ));
        expect(screen.getByText('Борода')).toBeTruthy();
        expect(screen.queryByText('Маникюр')).toBeNull();
        expect(screen.getByTestId('business-audience')).toBeTruthy();

        mockAudience = 'women';
        view.rerender(withQuery(<BusinessPageContent data={page('men', [service('s3', 'Борода', 'men')])} onChooseTime={jest.fn()} onOpenMap={jest.fn()} />));
        expect(screen.getByText('Здесь услуги только для мужчин')).toBeTruthy();
        expect(screen.queryByText('Борода')).toBeNull();
        fireEvent.press(screen.getByText('Показать услуги для мужчин'));
        expect(mockChoose).toHaveBeenCalledWith('men');
    });

    test('booking step 2 offers the services of the side; the salon side applies to every service', async () => {
        mockAudience = 'women';
        jest.mocked(supabase.from).mockImplementation(((table: string) => {
            if (table === 'services') {
                return chain({ data: [service('s1', 'Маникюр', 'women'), service('s2', 'Стрижка', 'all'), service('s3', 'Борода', 'men')], error: null });
            }
            if (table === 'businesses') return chain({ data: { audience: 'all' }, error: null });
            // Masters fail to load: every visible service stays (the master step shows the error).
            return chain({ data: null, error: { message: 'Network request failed' } });
        }) as never);
        api.mockRejectedValue(new Error('Network request failed'));
        const bookingData = { business: { id: 'biz-1', tz: 'Asia/Bishkek' }, branchId: 'br-1', serviceIds: [] };
        const wrapper = ({ children }: { children: React.ReactNode }) => withQuery(<>{children}</>);
        const { result } = renderHook(() => useBookingStep2Services({ bookingData, setServices: jest.fn(), setServiceId: jest.fn() }), { wrapper });
        await waitFor(() => expect(result.current.servicesData).toBeDefined(), { timeout: 5000 });
        expect(result.current.servicesData!.map((s) => s.id)).toEqual(['s1', 's2']);
        expect(result.current.salonSide).toBeNull();
        expect(result.current.showAudienceSwitch).toBe(true);
    });

    test('«Записаться снова»: a preset service of the other side stays offered (docs/REBOOK.md)', async () => {
        mockAudience = 'women';
        jest.mocked(supabase.from).mockImplementation(((table: string) => {
            if (table === 'services') {
                return chain({ data: [service('s1', 'Маникюр', 'women'), service('s3', 'Борода', 'men')], error: null });
            }
            if (table === 'businesses') return chain({ data: { audience: 'all' }, error: null });
            return chain({ data: null, error: { message: 'Network request failed' } });
        }) as never);
        api.mockRejectedValue(new Error('Network request failed'));
        const bookingData = { business: { id: 'biz-1', tz: 'Asia/Bishkek' }, branchId: 'br-1', serviceIds: ['s3'], keepServiceIds: ['s3'] };
        const wrapper = ({ children }: { children: React.ReactNode }) => withQuery(<>{children}</>);
        const { result } = renderHook(() => useBookingStep2Services({ bookingData, setServices: jest.fn(), setServiceId: jest.fn() }), { wrapper });
        await waitFor(() => expect(result.current.servicesData).toBeDefined(), { timeout: 5000 });
        expect(result.current.servicesData!.map((s) => s.id)).toEqual(['s1', 's3']);
    });

    test('booking step 2 in a men salon names the side for a client of women', async () => {
        mockAudience = 'women';
        jest.mocked(supabase.from).mockImplementation(((table: string) => {
            if (table === 'services') return chain({ data: [service('s2', 'Стрижка', 'all')], error: null });
            if (table === 'businesses') return chain({ data: { audience: 'men' }, error: null });
            return chain({ data: null, error: { message: 'Network request failed' } });
        }) as never);
        api.mockRejectedValue(new Error('Network request failed'));
        const bookingData = { business: { id: 'biz-1', tz: 'Asia/Bishkek' }, branchId: 'br-1', serviceIds: [] };
        const wrapper = ({ children }: { children: React.ReactNode }) => withQuery(<>{children}</>);
        const { result } = renderHook(() => useBookingStep2Services({ bookingData, setServices: jest.fn(), setServiceId: jest.fn() }), { wrapper });
        await waitFor(() => expect(result.current.salonSide).toBe('men'), { timeout: 5000 });
        expect(result.current.servicesData).toEqual([]);
    });

    test('the catalog asks the API for the side and an empty side offers the other one', async () => {
        mockAudience = 'men';
        jest.mocked(supabase.from).mockImplementation(() => chain({ data: [], error: null }) as never);
        api.mockImplementation(async (endpoint: string) => (endpoint.startsWith('/mobile/businesses') ? [] : { ok: true, data: [] }));
        render(withQuery(<HomeScreen />));
        expect(await screen.findByText('Для мужчин здесь пока ничего нет', {}, { timeout: 5000 })).toBeTruthy();
        expect(api).toHaveBeenCalledWith('/mobile/businesses?audience=men&page=1&limit=20');
        fireEvent.press(screen.getByText('Показать услуги для женщин'));
        expect(mockChoose).toHaveBeenCalledWith('women');
    });

    test('«Рядом» on the map sends the side only when one is chosen', () => {
        expect(nearbyEndpoint(40.5, 72.8, 'women')).toBe('/branches/nearby?lat=40.5&lon=72.8&limit=50&audience=women');
        expect(nearbyEndpoint(40.5, 72.8, null)).not.toContain('audience');
    });
});

describe('owner side', () => {
    // The form of a new service reads the working masters.
    beforeEach(() => { jest.mocked(supabase.from).mockImplementation(() => chain({ data: [], error: null }) as never); });

    const params = { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' };
    const overview = (businessAudience: 'women' | 'men' | 'all') => ({
        services: [],
        branches: [{ id: 'b1', name: 'Центр' }],
        bizName: 'Low Fade',
        bizCity: null,
        businessAudience,
    });

    test('the payload carries the audience only when the salon is for everyone', () => {
        const form = { ...NEW_SERVICE_FORM, name_ru: 'Борода', branch_ids: ['b1'], audience: 'men' as const };
        expect(buildServicePayload(form, undefined, 'all')).toMatchObject({ audience: 'men' });
        expect(buildServicePayload(form, undefined, 'men')).not.toHaveProperty('audience');
        expect(buildServicePayload(form)).not.toHaveProperty('audience');
    });

    test('a salon for everyone asks «Для кого услуга» and sends the choice', async () => {
        api.mockImplementation(async (endpoint: string) => (endpoint === '/services/create' ? { ok: true, data: { id: 'new' } } : { ok: true, data: overview('all') }));
        render(withQuery(<ServiceEditScreen {...props(params)} />));
        fireEvent.press(await screen.findByTestId('service-more'));
        expect(screen.getByText('Для кого услуга')).toBeTruthy();
        fireEvent.changeText(screen.getByTestId('service-name-ru'), 'Борода');
        // The only branch is not a question.
        expect(screen.queryByTestId('service-branch-b1')).toBeNull();
        fireEvent.press(screen.getByTestId('service-audience-men'));
        fireEvent.press(screen.getByText('Сохранить'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/services/create', expect.objectContaining({ method: 'POST' })));
        const body = JSON.parse((api.mock.calls.find(([e]) => e === '/services/create')![1] as RequestInit).body as string);
        expect(body).toMatchObject({ audience: 'men', branch_ids: ['b1'] });
    });

    test('a salon for men shows the inherited caption and sends no audience', async () => {
        api.mockImplementation(async (endpoint: string) => (endpoint === '/services/create' ? { ok: true, data: { id: 'new' } } : { ok: true, data: overview('men') }));
        render(withQuery(<ServiceEditScreen {...props(params)} />));
        fireEvent.press(await screen.findByTestId('service-more'));
        expect(screen.getByText('Для мужчин, как указано для бизнеса')).toBeTruthy();
        expect(screen.queryByTestId('service-audience-men')).toBeNull();
        fireEvent.changeText(screen.getByTestId('service-name-ru'), 'Борода');
        fireEvent.press(screen.getByText('Сохранить'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/services/create', expect.objectContaining({ method: 'POST' })));
        const body = JSON.parse((api.mock.calls.find(([e]) => e === '/services/create')![1] as RequestInit).body as string);
        expect(body).not.toHaveProperty('audience');
    });

    test('settings: «Для кого ваши услуги» is saved through contact-settings', async () => {
        const settings = { contact_phone: null, contact_whatsapp: null, contact_email: null, website_url: null, tz: 'Asia/Bishkek', audience: 'all' };
        api.mockImplementation(async (_endpoint: string, init?: RequestInit) => (init?.method === 'POST'
            ? { ok: true, data: { ...settings, audience: 'men' } }
            : { ok: true, data: settings }));
        render(withQuery(<BusinessSettingsScreen {...props(params)} />));
        expect(await screen.findByText('Для кого ваши услуги')).toBeTruthy();
        fireEvent.press(screen.getByTestId('settings-audience-men'));
        fireEvent.press(screen.getByTestId('settings-audience-save'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/dashboard/contact-settings', expect.objectContaining({ method: 'POST' })));
        const body = JSON.parse((api.mock.calls.find(([, i]) => (i as RequestInit | undefined)?.method === 'POST')![1] as RequestInit).body as string);
        expect(body).toEqual({ audience: 'men' });
        expect(await screen.findByText('Сохранено.')).toBeTruthy();
    });
});

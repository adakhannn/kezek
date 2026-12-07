import React from 'react';
import { Linking } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import BusinessScreen, { BusinessPageContent } from '../../screens/business/BusinessScreen';
import {
    formatServicePrice,
    promotionTitle,
    resolvePublicContacts,
    sanitizeDirectoryLinks,
    type BusinessPageData,
} from '../../screens/business/businessPageModel';
import { fetchBusinessPage } from '../../screens/business/useBusinessPageData';
import { createTranslate } from '../../i18n';
import { supabase } from '../../lib/supabase';
import { createTestQueryClient } from '../testQueryClient';

const mockNavigate = jest.fn();
let mockRouteParams: Record<string, unknown> = { slug: 'salon' };

jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate }),
    useRoute: () => ({ params: mockRouteParams }),
}));

jest.mock('../../lib/analytics', () => ({ trackMobileEvent: jest.fn() }));

const data: BusinessPageData = {
    business: {
        id: 'biz-1',
        slug: 'salon',
        name: 'Salon Aru',
        address: 'Ош, Ленина 1',
        phones: ['+996555000111'],
        contact_phone: '+996555000111',
        contact_whatsapp: '+996555000222',
        contact_email: null,
        website_url: 'http://insecure.example',
        review_avg: 4.25,
        review_count: 12,
    },
    branches: [
        {
            id: 'br-1',
            name: 'Центр',
            address: 'Ленина 1',
            review_avg: 4.8,
            review_count: 37,
            directory_links: {
                instagram: 'instagram.com/salon',
                two_gis: 'https://evil.example/2gis',
                google_maps: 'https://maps.google.com/?q=1',
                yandex_maps: null,
            },
            inherit_business_contacts: true,
        },
    ],
    services: [
        { id: 's-1', name_ru: 'Стрижка', name_en: 'Haircut', duration_min: 45, price_from: 1000, price_to: 1500, branch_id: 'br-1' },
        { id: 's-2', name_ru: 'Укладка', duration_min: 30, price_from: null, price_to: null, branch_id: 'br-1' },
    ],
    staff: [{ id: 'st-1', full_name: 'Айгуль', branch_id: 'br-1', avatar_url: null, review_avg: null, review_count: 1 }],
    promotions: [
        {
            id: 'p-1',
            branch_id: 'br-1',
            promotion_type: 'first_visit_discount',
            title_ru: '',
            description_ru: 'Для новых клиентов на любую услугу',
            params: { discount_percent: 20 },
            valid_to: '2026-12-31',
        },
    ],
};

describe('business page model', () => {
    const t = createTranslate('ru');

    test('directory links lead only to their own service, as on the web', () => {
        expect(sanitizeDirectoryLinks(data.branches[0].directory_links)).toEqual({
            instagram: 'https://instagram.com/salon',
            two_gis: null,
            google_maps: 'https://maps.google.com/?q=1',
            yandex_maps: null,
        });
    });

    test('contacts: branch values, then the business ones; only an https website', () => {
        expect(resolvePublicContacts(data.business, data.branches[0])).toEqual({
            phone: '+996555000111',
            whatsapp: '+996555000222',
            email: null,
            website: null,
        });
        expect(resolvePublicContacts(data.business, { ...data.branches[0], inherit_business_contacts: false }).phone).toBeNull();
    });

    test('prices and promotion texts', () => {
        expect(formatServicePrice(data.services[0], t)).toBe(`${(1000).toLocaleString('ru-RU')}–${(1500).toLocaleString('ru-RU')} сом`);
        expect(formatServicePrice(data.services[1], t)).toBe('Цена по запросу');
        expect(promotionTitle(data.promotions[0], t)).toBe('Скидка 20% на первый визит');
        expect(promotionTitle({ ...data.promotions[0], title_ru: 'Осень', title_en: 'Autumn' }, createTranslate('en'))).toBe('Autumn');
    });
});

describe('BusinessPageContent', () => {
    beforeEach(() => {
        jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    });

    afterEach(() => jest.restoreAllMocks());

    test('a storefront: identity, services, masters, branches with route and call, promotions', () => {
        const onBook = jest.fn();
        const onBookWith = jest.fn();
        render(<BusinessPageContent data={data} onBook={onBook} onBookWith={onBookWith} onOpenMap={jest.fn()} />);

        expect(screen.getByText('Salon Aru')).toBeTruthy();
        // One quiet rating line, no pill; the master with one review shows no rating at all.
        expect(screen.getByText('★ 4.3 · 12 отзывов')).toBeTruthy();
        expect(screen.queryByText('Новый')).toBeNull();
        // No owner metrics and no badges that every salon has.
        expect(screen.queryByText('Проверенный бизнес')).toBeNull();
        expect(screen.queryByText('Онлайн-запись доступна')).toBeNull();
        expect(screen.queryByText('Команда')).toBeNull();

        expect(screen.getByText('Стрижка')).toBeTruthy();
        expect(screen.getByText('45 мин')).toBeTruthy();
        expect(screen.getByText('Мастера')).toBeTruthy();
        expect(screen.getByText('Айгуль')).toBeTruthy();
        expect(screen.getByText('Скидка 20% на первый визит')).toBeTruthy();
        expect(screen.getByText('Для новых клиентов на любую услугу')).toBeTruthy();
        expect(screen.getByText('до 31.12.2026')).toBeTruthy();

        // Only the links of their own services; 2GIS pointed elsewhere and is hidden.
        expect(screen.getByLabelText('Instagram')).toBeTruthy();
        expect(screen.getByLabelText('Google Карты')).toBeTruthy();
        expect(screen.queryByLabelText('2ГИС')).toBeNull();
        fireEvent.press(screen.getByLabelText('Instagram'));
        expect(Linking.openURL).toHaveBeenCalledWith('https://instagram.com/salon');
        // The route uses the branch's own valid map link; the call its phone.
        fireEvent.press(screen.getByLabelText('Маршрут до филиала «Центр»'));
        expect(Linking.openURL).toHaveBeenCalledWith('https://maps.google.com/?q=1');
        fireEvent.press(screen.getByLabelText('Позвонить в филиал «Центр»'));
        expect(Linking.openURL).toHaveBeenCalledWith('tel:+996555000111');
        // WhatsApp stays reachable in «Контакты».
        expect(screen.getByText('Контакты')).toBeTruthy();

        // A service row starts booking at its branch with that service preselected; a master card with that master.
        fireEvent.press(screen.getByTestId('business-service-s-1'));
        expect(onBookWith).toHaveBeenCalledWith({ branch: 'br-1', service: 's-1' });
        fireEvent.press(screen.getByTestId('business-master-st-1'));
        expect(onBookWith).toHaveBeenCalledWith({ branch: 'br-1', staff: 'st-1' });

        fireEvent.press(screen.getAllByText('Записаться')[0]);
        expect(onBook).toHaveBeenCalled();
    });

    test('a salon without reviews says «Новый салон» once; one service in two branches is one row', () => {
        const twoBranches: BusinessPageData = {
            ...data,
            business: { ...data.business, review_avg: null, review_count: 0 },
            branches: [data.branches[0], { id: 'br-2', name: 'Юг', address: 'Кыргызстан, Ош, улица Масалиева, 44' }],
            services: [data.services[0], { ...data.services[0], id: 's-3', branch_id: 'br-2' }],
            promotions: [],
        };
        const onBookWith = jest.fn();
        render(<BusinessPageContent data={twoBranches} onBook={jest.fn()} onBookWith={onBookWith} onOpenMap={jest.fn()} />);

        expect(screen.getAllByText('Новый салон')).toHaveLength(1);
        expect(screen.getByText('2 филиала')).toBeTruthy();
        expect(screen.getAllByText('Стрижка')).toHaveLength(1);
        expect(screen.getByText('45 мин · в 2 филиалах')).toBeTruthy();
        // The list shows the short address line.
        expect(screen.getByText('улица Масалиева, 44')).toBeTruthy();
        // No «Акции 0» anywhere.
        expect(screen.queryByTestId('business-promotions')).toBeNull();
        fireEvent.press(screen.getByTestId('business-service-s-1'));
        expect(onBookWith).toHaveBeenCalledWith({});
    });

    test('a business without branches cannot be booked', () => {
        render(<BusinessPageContent data={{ ...data, branches: [] }} onBook={jest.fn()} onOpenMap={jest.fn()} />);

        expect(screen.queryByText('Записаться')).toBeNull();
        expect(screen.getByText('Здесь пока нельзя записаться онлайн. Загляните позже.')).toBeTruthy();
    });

    test('a business nobody can book yet shows a calm state (package 3)', () => {
        const t = createTranslate('ru');
        render(<BusinessPageContent data={{ ...data, branches: [], services: [], staff: [], promotions: [], bookable: false }} onBook={jest.fn()} onOpenMap={jest.fn()} />);

        expect(screen.getByTestId('business-page-not-ready')).toBeTruthy();
        expect(screen.getByText(t('discovery.business.notReady.title'))).toBeTruthy();
        expect(screen.queryByText(t('discovery.business.verified'))).toBeNull();
        expect(screen.queryByText(t('discovery.business.book'))).toBeNull();
        expect(screen.queryByText(t('discovery.business.noBranches'))).toBeNull();
        expect(screen.queryByText('0')).toBeNull();
        // The salon can still be reached directly.
        expect(screen.getByText(t('discovery.business.notReady.contactsHint'))).toBeTruthy();
    });

    test('the calm state has no empty contact block when the salon left no contacts', () => {
        const business = { ...data.business, phones: [], contact_phone: null, contact_whatsapp: null, website_url: null };
        render(<BusinessPageContent data={{ ...data, business, bookable: false }} onBook={jest.fn()} onOpenMap={jest.fn()} />);

        expect(screen.queryByTestId('business-not-ready-contacts')).toBeNull();
    });

    test('shows the salon description and photo (package 3)', () => {
        const logo = 'https://db.test/storage/v1/object/public/avatars/business-logos/biz-1/1.png';
        render(<BusinessPageContent data={{ ...data, business: { ...data.business, description: 'Уютный салон в центре', logo_url: logo } }} onBook={jest.fn()} onOpenMap={jest.fn()} />);

        expect(screen.getByTestId('business-description').props.children).toBe('Уютный салон в центре');
        expect(JSON.stringify(screen.toJSON())).toContain(logo);
    });

    test('a cover photo shows above the identity; without one the logo layout stays', () => {
        const cover = 'https://db.test/storage/v1/object/public/covers/biz-1.jpg';
        const { rerender } = render(<BusinessPageContent data={data} onBook={jest.fn()} onOpenMap={jest.fn()} />);
        expect(screen.queryByTestId('business-cover', { includeHiddenElements: true })).toBeNull();
        expect(screen.getByTestId('business-logo', { includeHiddenElements: true })).toBeTruthy();
        rerender(<BusinessPageContent data={{ ...data, business: { ...data.business, cover_url: cover } }} onBook={jest.fn()} onOpenMap={jest.fn()} />);
        expect(screen.getByTestId('business-cover', { includeHiddenElements: true })).toBeTruthy();
        expect(JSON.stringify(screen.toJSON())).toContain(cover);
    });
});

describe('BusinessScreen', () => {
    const mockedFrom = supabase.from as jest.Mock;

    function table(result: { data: unknown; error: null }) {
        const builder: Record<string, jest.Mock> = {};
        for (const method of ['select', 'eq', 'in', 'order', 'limit']) {
            builder[method] = jest.fn(() => builder);
        }
        builder.maybeSingle = jest.fn(async () => result);
        (builder as unknown as { then: unknown }).then = (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve);
        return builder;
    }

    beforeEach(() => {
        mockNavigate.mockClear();
        mockRouteParams = { slug: 'salon', previewName: 'Salon Aru' };
        (supabase.rpc as jest.Mock).mockResolvedValue({ data: true, error: null });
        mockedFrom.mockImplementation((name: string) => {
            switch (name) {
                case 'businesses':
                    return table({ data: data.business, error: null });
                case 'branches':
                    return table({ data: data.branches, error: null });
                case 'services':
                    return table({ data: data.services, error: null });
                case 'staff':
                    return table({ data: data.staff, error: null });
                case 'branch_promotions':
                    return table({ data: data.promotions, error: null });
                default:
                    return table({ data: [], error: null });
            }
        });
    });

    test('reads the public tables like the web page and opens the booking flow for the slug', async () => {
        const page = await fetchBusinessPage('salon');
        expect(page?.business.id).toBe('biz-1');
        expect(page?.promotions).toHaveLength(1);
        expect(page?.bookable).toBe(true);
        expect(supabase.rpc).toHaveBeenCalledWith('business_is_bookable', { p_biz_id: 'biz-1' });
        expect(mockedFrom.mock.calls.map(([name]) => name)).toEqual([
            'businesses',
            'branches',
            'services',
            'staff',
            'branch_promotions',
        ]);
        // The salon cover («Обложка салона») is read with the salon.
        expect(mockedFrom.mock.results[0].value.select).toHaveBeenCalledWith(expect.stringContaining('logo_url,cover_url'));

        render(
            <QueryClientProvider client={createTestQueryClient()}>
                <BusinessScreen />
            </QueryClientProvider>,
        );

        fireEvent.press((await screen.findAllByText('Записаться', {}, { timeout: 5000 }))[0]);
        expect(mockNavigate).toHaveBeenCalledWith('Booking', { slug: 'salon', previewName: 'Salon Aru' });
    });

    test('a business nobody can book opens the calm state, a failed check keeps the page', async () => {
        (supabase.rpc as jest.Mock).mockResolvedValueOnce({ data: false, error: null });
        expect((await fetchBusinessPage('salon'))?.bookable).toBe(false);

        (supabase.rpc as jest.Mock).mockResolvedValueOnce({ data: null, error: { message: 'down' } });
        expect((await fetchBusinessPage('salon'))?.bookable).toBe(true);

        (supabase.rpc as jest.Mock).mockResolvedValue({ data: false, error: null });
        render(
            <QueryClientProvider client={createTestQueryClient()}>
                <BusinessScreen />
            </QueryClientProvider>,
        );
        expect(await screen.findByText('Салон ещё готовится к онлайн-записи', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByText('Записаться')).toBeNull();
    });

    test('an unknown slug shows the not-found state', async () => {
        mockedFrom.mockImplementation(() => table({ data: null, error: null }));

        render(
            <QueryClientProvider client={createTestQueryClient()}>
                <BusinessScreen />
            </QueryClientProvider>,
        );

        expect(await screen.findByText('Бизнес не найден')).toBeTruthy();
        fireEvent.press(screen.getByText('Вернуться в каталог'));
        expect(mockNavigate).toHaveBeenCalledWith('Main', { screen: 'Home' });
    });
});

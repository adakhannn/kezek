/**
 * Ratings v2 in the app (docs/RATINGS_V2.md §3): «Лучшие мастера», the master's consent and places,
 * the owner's settings switch, the service specialty and the branch city.
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { apiRequest } from '../../lib/api';
import { buildBranchPayload, branchFormFrom } from '../../screens/manage/catalog/branchForm';
import type { BranchForEdit, ServiceForEdit } from '../../screens/manage/catalog/catalogApi';
import { resetCurrentBusiness } from '../../screens/manage/currentBusiness';
import BusinessSettingsScreen from '../../screens/manage/catalog/BusinessSettingsScreen';
import { buildServicePayload, NEW_SERVICE_FORM, serviceFormFrom } from '../../screens/manage/catalog/serviceForm';
import TopMastersScreen, { choosePeriod, chooseSpecialty, openRankingCities } from '../../screens/rankings/TopMastersScreen';
import { returningPercent, type RankingPeriod } from '../../screens/rankings/rankingsApi';
import { StaffRankingBlock } from '../../screens/staff/StaffRankingBlock';
import { createTestQueryClient } from '../testQueryClient';

jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn() }),
    useRoute: () => ({ params: {} }),
}));
const mockShowToast = jest.fn();
jest.mock('../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
type Handler = (endpoint: string, options?: RequestInit) => unknown;
const mockApi = (handler: Handler) => api.mockImplementation(async (endpoint: string, options?: RequestInit) => {
    if (endpoint === '/me/current-business') return { ok: true };
    return handler(endpoint, options);
});

const renderWithQuery = (node: React.ReactElement) => render(
    <QueryClientProvider client={createTestQueryClient()}>{node}</QueryClientProvider>,
);

jest.setTimeout(20000);

beforeEach(() => {
    jest.clearAllMocks();
    resetCurrentBusiness();
});

const NOVEMBER: RankingPeriod = {
    period_kind: 'month',
    period_start: '2026-11-01',
    computed_at: '2026-11-30T21:00:00Z',
    groups: [
        { city: 'osh', specialty: 'barber', participants: 7, reviews_count: 40, published: true },
        { city: 'bishkek', specialty: 'nails', participants: 2, reviews_count: 6, published: false },
    ],
};
const YEAR: RankingPeriod = { period_kind: 'year', period_start: '2025-01-01', computed_at: null, groups: [] };
/** Audit P2: a city with 10+ businesses with reviews, so the top is open. */
const OPEN = { rankingsOpen: true, openCities: ['osh', 'bishkek', 'other'] };

describe('«Лучшие мастера»', () => {
    test('the period and specialty chosen as the website /top', () => {
        expect(choosePeriod([YEAR, NOVEMBER], null)).toBe(NOVEMBER);
        expect(choosePeriod([YEAR, NOVEMBER], 'year:2025-01-01')).toBe(YEAR);
        expect(choosePeriod([YEAR], 'month:2026-10-01')).toBe(YEAR);
        expect(choosePeriod([], null)).toBeNull();
        expect(chooseSpecialty(NOVEMBER, 'osh', null)).toBe('barber');
        expect(chooseSpecialty(NOVEMBER, 'bishkek', null)).toBe('hair');
        expect(chooseSpecialty(NOVEMBER, 'osh', 'nails')).toBe('nails');
        expect([0.637, 0, 1, null, undefined, 1.2, -0.1].map(returningPercent)).toEqual([64, 0, 100, null, null, null, null]);
    });

    test('the top-10 of the latest month; «Записаться» opens the booking with that master', async () => {
        mockApi((endpoint) => {
            if (endpoint === '/rankings/periods') return { ok: true, data: { periods: [NOVEMBER, YEAR], ...OPEN } };
            if (endpoint.startsWith('/rankings?')) {
                return {
                    ok: true,
                    data: {
                        period_kind: 'month', period_start: '2026-11-01', city: 'osh', specialty: 'barber', status: 'published', participants: 7,
                        items: [{
                            place: 1, staff_id: 'st-1', full_name: 'Айбек', avatar_url: null, branch_id: 'br-1',
                            business: { id: 'biz-1', name: 'Low Fade', slug: 'low-fade' }, score: 4.86, reviews_count: 21,
                            returning_share: 0.637, clients_count: 33,
                        }, {
                            // Unknown returning (null) and an older server (missing): no line.
                            place: 2, staff_id: 'st-2', full_name: 'Бакыт', avatar_url: null, branch_id: null,
                            business: { id: 'biz-2', name: 'Fade Up', slug: 'fade-up' }, score: 4.5, reviews_count: 9, returning_share: null, clients_count: 0,
                        }],
                    },
                };
            }
            return { ok: true };
        });
        renderWithQuery(<TopMastersScreen />);

        expect(await screen.findByText('Айбек')).toBeTruthy();
        expect(api).toHaveBeenCalledWith('/rankings?period=month&start=2026-11-01&city=osh&specialty=barber', undefined);
        expect(screen.getByText('Барбер · Ош · ноябрь 2026')).toBeTruthy();
        // Direction C §5.9: «★ 4.9» in ink, the reviews in ink2; one composed label per row.
        expect(screen.getByText('★ 4.9')).toBeTruthy();
        expect(screen.getByLabelText('1 место, Айбек, Low Fade, ★ 4.9 · 21 отзыв, 64% клиентов возвращаются')).toBeTruthy();
        // The master ranking score counts returning clients (commit 4876c565).
        expect(screen.getAllByTestId('top-item-returning').map((node) => node.props.children)).toEqual(['64% клиентов возвращаются']);
        fireEvent.press(screen.getByLabelText('Записаться к мастеру Айбек'));
        // The salon page on the master's branch with the master filter (no flow step in between).
        expect(mockNavigate).toHaveBeenCalledWith('Business', { slug: 'low-fade', previewName: 'Low Fade', branch: 'br-1', staff: 'st-1' });
    });

    test('too few masters: «Рейтинг появится, когда наберётся больше мастеров»', async () => {
        mockApi((endpoint) => {
            if (endpoint === '/rankings/periods') return { ok: true, data: { periods: [NOVEMBER], ...OPEN } };
            return { ok: true, data: { period_kind: 'month', period_start: '2026-11-01', city: 'osh', specialty: 'barber', status: 'few_participants', participants: 2, items: [] } };
        });
        renderWithQuery(<TopMastersScreen />);
        expect(await screen.findByText('Рейтинг появится, когда наберётся больше мастеров')).toBeTruthy();
    });

    test('closed top (audit P2): no open city, an older server without the field — nothing but «появится»', async () => {
        for (const data of [{ periods: [NOVEMBER], rankingsOpen: false, openCities: [] }, { periods: [NOVEMBER] }]) {
            mockApi(() => ({ ok: true, data }));
            const { unmount } = renderWithQuery(<TopMastersScreen />);
            expect(await screen.findByTestId('top-not-open')).toBeTruthy();
            expect(screen.getByText('Рейтинг мастеров появится, когда в городе наберётся достаточно салонов с отзывами.')).toBeTruthy();
            expect(api).not.toHaveBeenCalledWith(expect.stringMatching(/^\/rankings\?/), undefined);
            unmount();
            api.mockReset();
        }
    });

    test('only the open cities are offered (audit P2)', async () => {
        mockApi((endpoint) => {
            if (endpoint === '/rankings/periods') return { ok: true, data: { periods: [NOVEMBER], rankingsOpen: true, openCities: ['bishkek', 'mars'] } };
            return { ok: true, data: { period_kind: 'month', period_start: '2026-11-01', city: 'bishkek', specialty: 'hair', status: 'not_ready', participants: 0, items: [] } };
        });
        renderWithQuery(<TopMastersScreen />);
        await waitFor(() => expect(api).toHaveBeenCalledWith('/rankings?period=month&start=2026-11-01&city=bishkek&specialty=hair', undefined));
        expect(screen.queryByText('Ош')).toBeNull();
        expect(openRankingCities(['other', 'osh'])).toEqual(['osh', 'other']);
    });

    test('no period yet, and a failed read with a retry', async () => {
        mockApi(() => ({ ok: true, data: { periods: [], ...OPEN } }));
        const { unmount } = renderWithQuery(<TopMastersScreen />);
        expect(await screen.findByTestId('top-no-periods')).toBeTruthy();
        unmount();

        api.mockRejectedValue(new Error('offline'));
        renderWithQuery(<TopMastersScreen />);
        expect(await screen.findByText('Не удалось загрузить рейтинг')).toBeTruthy();
    });
});

describe('the master\'s consent', () => {
    test('hidden while the business\'s city has no public top, and on an older server (audit P2)', async () => {
        for (const extra of [{ rankingsOpen: false }, {}]) {
            mockApi(() => ({ ok: true, data: { optIn: true, businessOptOut: false, places: [], ...extra } }));
            const { unmount } = renderWithQuery(<StaffRankingBlock staffId="st-9" />);
            await waitFor(() => expect(api).toHaveBeenCalledWith('/staff/ranking-consent', expect.anything()));
            await act(async () => { await Promise.resolve(); });
            expect(screen.queryByTestId('staff-ranking')).toBeNull();
            expect(screen.queryByTestId('staff-ranking-open-top')).toBeNull();
            unmount();
            api.mockReset();
        }
    });

    test('shows the places, switches the consent with the master\'s card and says when the salon opted out', async () => {
        let optIn = false;
        mockApi((endpoint, options) => {
            if (endpoint === '/staff/ranking-consent' && options?.method === 'POST') {
                optIn = JSON.parse(String(options.body)).optIn;
                return { ok: true, data: { optIn } };
            }
            if (endpoint === '/staff/ranking-consent') {
                return {
                    ok: true,
                    data: {
                        optIn, businessOptOut: true, rankingsOpen: true,
                        places: [{ period_kind: 'year', period_start: '2025-01-01', city: 'osh', specialty: 'hair', place: 3, score: 4.7, reviews_count: 30 }],
                    },
                };
            }
            return { ok: true };
        });
        renderWithQuery(<StaffRankingBlock staffId="st-9" />);

        expect(await screen.findByText('3 место · Парикмахер · Ош · 2025 год')).toBeTruthy();
        expect(screen.getByText('Владелец отключил участие бизнеса в рейтинге, поэтому вас в нём не будет.')).toBeTruthy();
        expect(api).toHaveBeenCalledWith('/staff/ranking-consent', expect.objectContaining({ headers: { 'x-kezek-staff-id': 'st-9' } }));

        fireEvent.press(screen.getByTestId('staff-ranking-consent'));
        await waitFor(() => expect(optIn).toBe(true));
        expect(api).toHaveBeenCalledWith('/staff/ranking-consent', expect.objectContaining({
            method: 'POST', headers: { 'x-kezek-staff-id': 'st-9' }, body: JSON.stringify({ optIn: true }),
        }));
        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Сохранено', 'success'));
        expect(screen.getByTestId('staff-ranking-consent').props.accessibilityState).toEqual(expect.objectContaining({ checked: true }));
    });

    test('a failed save puts the switch back', async () => {
        mockApi((endpoint, options) => {
            if (options?.method === 'POST') throw new Error('offline');
            return { ok: true, data: { optIn: true, businessOptOut: false, places: [], rankingsOpen: true } };
        });
        renderWithQuery(<StaffRankingBlock staffId="st-9" />);
        expect(await screen.findByText('Пока нет мест в топ-10. Итоги подводятся 1-го числа каждого месяца.')).toBeTruthy();
        fireEvent.press(screen.getByTestId('staff-ranking-consent'));
        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Не удалось сохранить. Попробуйте ещё раз.', 'error'));
        await waitFor(() => expect(screen.getByTestId('staff-ranking-consent').props.accessibilityState).toEqual(expect.objectContaining({ checked: true })));
    });
});

describe('the owner', () => {
    test('«Не участвовать в рейтинге лучших мастеров» is saved at once', async () => {
        const posts: unknown[] = [];
        mockApi((endpoint, options) => {
            if (endpoint === '/dashboard/contact-settings' && options?.method === 'POST') {
                posts.push(JSON.parse(String(options.body)));
                return { ok: true, data: { ranking_opt_out: true } };
            }
            if (endpoint === '/dashboard/contact-settings') {
                return { ok: true, data: { contact_phone: null, contact_whatsapp: null, contact_email: null, website_url: null, tz: 'Asia/Bishkek', ranking_opt_out: false } };
            }
            return { ok: true };
        });
        const props = { route: { params: { bizId: 'biz-1', bizName: 'Low Fade' } } } as unknown as React.ComponentProps<typeof BusinessSettingsScreen>;
        renderWithQuery(<BusinessSettingsScreen {...props} />);

        fireEvent.press(await screen.findByTestId('settings-ranking-opt-out'));
        await waitFor(() => expect(posts).toEqual([{ rankingOptOut: true }]));
        expect(await screen.findByText('Сохранено')).toBeTruthy();
    });

    test('the opt-out explanation is not cut to two lines', async () => {
        // On a phone the hint wrapped to three lines and ended in «даже если сами согласил…».
        mockApi((endpoint) => endpoint === '/dashboard/contact-settings'
            ? { ok: true, data: { contact_phone: null, contact_whatsapp: null, contact_email: null, website_url: null, tz: 'Asia/Bishkek', ranking_opt_out: false } }
            : { ok: true });
        const props = { route: { params: { bizId: 'biz-1', bizName: 'Low Fade' } } } as unknown as React.ComponentProps<typeof BusinessSettingsScreen>;
        renderWithQuery(<BusinessSettingsScreen {...props} />);

        const hint = await screen.findByText('Ваши мастера не попадут в рейтинг, даже если сами согласились.');
        expect(hint.props.numberOfLines).toBeGreaterThan(2);
    });

    test('«Просить клиентов оставить отзыв» is on by default and saved at once; an older server hides it', async () => {
        const posts: unknown[] = [];
        let enabled: boolean | undefined = true;
        mockApi((endpoint, options) => {
            if (endpoint === '/dashboard/contact-settings' && options?.method === 'POST') {
                posts.push(JSON.parse(String(options.body)));
                return { ok: true, data: { review_requests_enabled: false } };
            }
            if (endpoint === '/dashboard/contact-settings') {
                return { ok: true, data: { contact_phone: null, contact_whatsapp: null, contact_email: null, website_url: null, tz: 'Asia/Bishkek', review_requests_enabled: enabled } };
            }
            return { ok: true };
        });
        const props = { route: { params: { bizId: 'biz-1', bizName: 'Low Fade' } } } as unknown as React.ComponentProps<typeof BusinessSettingsScreen>;
        const view = renderWithQuery(<BusinessSettingsScreen {...props} />);

        const row = await screen.findByTestId('settings-review-requests-switch');
        expect(screen.getByText('Просить клиентов оставить отзыв')).toBeTruthy();
        fireEvent.press(row);
        await waitFor(() => expect(posts).toEqual([{ reviewRequests: false }]));
        expect(await screen.findByText('Сохранено')).toBeTruthy();
        view.unmount();

        enabled = undefined;
        renderWithQuery(<BusinessSettingsScreen {...props} />);
        await screen.findByTestId('manage-settings-screen');
        expect(screen.queryByTestId('settings-review-requests')).toBeNull();
    });

    test('the service specialty: one value per group, sent as the website; an older server is left alone', () => {
        const service: ServiceForEdit = {
            service: { id: 's-1', name_ru: 'Стрижка', name_ky: null, name_en: null, duration_min: 30, price_from: 500, price_to: 0, active: true, branch_id: 'br-1', specialty: 'barber' },
            branches: [], serviceBranchIds: ['br-1'],
        };
        const form = serviceFormFrom(service);
        expect(form.specialty).toBe('barber');
        expect(buildServicePayload({ ...form, specialty: null }, 's-1')).toEqual(expect.objectContaining({ specialty: null }));
        expect(buildServicePayload(NEW_SERVICE_FORM)).toEqual(expect.objectContaining({ specialty: null }));

        const { specialty, ...rest } = service.service;
        void specialty;
        expect(serviceFormFrom({ ...service, service: rest }).specialty).toBeUndefined();
        expect(buildServicePayload(serviceFormFrom({ ...service, service: rest }), 's-1')).not.toHaveProperty('specialty');
    });

    test('the branch city: sent only when the owner changed it, never by an older server', () => {
        const branch: BranchForEdit['branch'] = {
            id: 'b1', name: 'Центр', address: null, is_active: true, lat: 40.53, lon: 72.8, rating_score: null,
            inherit_business_contacts: true, contact_phone: null, contact_whatsapp: null, contact_email: null, website_url: null, city: 'osh',
        };
        const initial = branchFormFrom(branch);
        expect(initial.city).toBe('osh');
        expect(buildBranchPayload(initial, initial)).not.toHaveProperty('city');
        expect(buildBranchPayload({ ...initial, city: 'bishkek' }, initial)).toEqual(expect.objectContaining({ city: 'bishkek' }));
        expect(buildBranchPayload({ ...initial, city: null }, initial)).toEqual(expect.objectContaining({ city: null }));

        const { city, ...older } = branch;
        void city;
        expect(branchFormFrom(older).city).toBeUndefined();
        expect(buildBranchPayload(branchFormFrom(older))).not.toHaveProperty('city');
    });
});

import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@shared-client/api';

import { createTranslate } from '../../../i18n/translate';
import { apiRequest } from '../../../lib/api';
import BranchPromotionsScreen from '../../../screens/manage/catalog/BranchPromotionsScreen';
import { createTestQueryClient } from '../../testQueryClient';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../screens/manage/currentBusiness', () => ({
    ensureCurrentBusiness: jest.fn(async () => undefined),
    refreshCurrentBusiness: jest.fn(async () => undefined),
}));

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn() }),
    useRoute: () => ({ params: {} }),
}));
const mockConfirm = jest.fn();
const mockShowToast = jest.fn();
jest.mock('../../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: mockConfirm }) }));
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

const ru = createTranslate('ru');
const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const LIST = '/dashboard/branches/b1/promotions';

type Listener = (event: { preventDefault: () => void }) => void;
let beforeRemove: Listener | null = null;
const navigation = {
    navigate: jest.fn(),
    goBack: jest.fn(),
    addListener: jest.fn((name: string, listener: Listener) => {
        if (name === 'beforeRemove') beforeRemove = listener;
        return () => { if (beforeRemove === listener) beforeRemove = null; };
    }),
};
const props = {
    navigation,
    route: { key: 'k', name: 'ManageBranchPromotions', params: { bizId: 'biz-1', branchId: 'b1', bizSlug: 'low-fade', branchName: 'Центр' } },
} as unknown as React.ComponentProps<typeof BranchPromotionsScreen>;

const promotion = (extra: Record<string, unknown> = {}) => ({
    id: 'p1', promotion_type: 'free_after_n_visits', params: { visit_count: 7 }, title_ru: 'Седьмой визит',
    is_active: true, valid_from: '2026-12-01', valid_to: null, created_at: '2026-11-01T00:00:00Z', usage_count: 0, ...extra,
});

let rows: Record<string, unknown>[] = [];
let billing: unknown = null;
let writeError: unknown = null;

function setupApi() {
    api.mockImplementation(async (endpoint: string, init?: RequestInit) => {
        if (endpoint === '/api/dashboard/billing') {
            if (!billing) throw new Error('offline');
            return { ok: true, data: billing } as never;
        }
        if (endpoint === LIST && (!init || !init.method)) return { ok: true, data: { promotions: rows } } as never;
        if (writeError) throw writeError;
        return { ok: true, data: {} } as never;
    });
}

const renderScreen = () => render(
    <QueryClientProvider client={createTestQueryClient()}><BranchPromotionsScreen {...props} /></QueryClientProvider>,
);
const writes = () => api.mock.calls.filter(([, init]) => init && (init as RequestInit).method);

jest.setTimeout(20000);

beforeEach(() => {
    jest.clearAllMocks();
    rows = [promotion()];
    billing = null;
    writeError = null;
    beforeRemove = null;
    mockConfirm.mockResolvedValue(true);
    setupApi();
});

describe('BranchPromotionsScreen (fix pack R1, R2, R8, R10, P16, P18)', () => {
    test('the list shows the condition and the formatted period; a hidden old type says it is unavailable', async () => {
        rows = [promotion(), promotion({ id: 'p2', promotion_type: 'birthday_discount', params: { discount_percent: 10 }, title_ru: 'ДР' })];
        renderScreen();
        expect(await screen.findByText('Седьмой визит', undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText('Каждый N-й визит бесплатно · Каждый 7-й визит в этом филиале — бесплатно')).toBeTruthy();
        expect(screen.getByText('Скидка в день рождения · Этот тип акции пока недоступен')).toBeTruthy();
        expect(screen.getAllByText(/Действует: 1 дек/)).toHaveLength(2);
    });

    test('create: only two types, inline errors instead of silent defaults, then the payload with the condition titles', async () => {
        rows = [];
        renderScreen();
        fireEvent.press(await screen.findByTestId('promotion-add', undefined, { timeout: 5000 }));
        expect(screen.getByTestId('promotion-type-free_after_n_visits')).toBeTruthy();
        expect(screen.getByTestId('promotion-type-first_visit_discount')).toBeTruthy();
        expect(screen.queryByTestId('promotion-type-referral_free')).toBeNull();
        expect(screen.queryByTestId('promotion-type-referral_discount_50')).toBeNull();

        fireEvent.changeText(screen.getByTestId('promotion-visit-count'), '1');
        fireEvent.press(screen.getByTestId('promotion-save'));
        expect(await screen.findByText(ru('catalog.branches.promotions.validation.visitCount'))).toBeTruthy();
        expect(writes()).toHaveLength(0);

        fireEvent.changeText(screen.getByTestId('promotion-visit-count'), '5');
        fireEvent.press(screen.getByTestId('promotion-save'));
        await waitFor(() => expect(writes()).toHaveLength(1));
        const [endpoint, init] = writes()[0];
        expect(endpoint).toBe(LIST);
        expect((init as RequestInit).headers).toEqual({ 'X-Kezek-Biz-Id': 'biz-1' });
        expect(JSON.parse((init as RequestInit).body as string)).toMatchObject({
            promotion_type: 'free_after_n_visits',
            params: { visit_count: 5 },
            title_ru: 'Каждый 5-й визит в этом филиале — бесплатно',
            title_ky: 'Бул филиалдагы ар бир 5-келүү — акысыз',
            title_en: 'Every visit number 5 at this branch is free',
        });
        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Акция создана', 'success'));
    });

    test('switching off asks first with the warning; a plan refusal on switching on opens the plan dialog', async () => {
        renderScreen();
        fireEvent.press(await screen.findByTestId('promotion-toggle-p1', undefined, { timeout: 5000 }));
        await waitFor(() => expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({
            title: 'Выключить акцию?',
            message: 'Изменение коснётся будущих визитов; уже оплаченные визиты не меняются.',
        })));
        await waitFor(() => expect(writes()).toHaveLength(1));
        expect(JSON.parse((writes()[0][1] as RequestInit).body as string)).toEqual({ is_active: false });
    });

    test('switching on refused by the plan (403) shows the plan dialog, not a raw code', async () => {
        rows = [promotion({ is_active: false })];
        writeError = new ApiError('plan_feature_required', 403, {
            ok: false, error: 'plan_feature_required', message: 'plan_feature_required',
            details: { feature: 'promotions', required_plan: 'studio', plan: 'start' },
        });
        renderScreen();
        fireEvent.press(await screen.findByTestId('promotion-toggle-p1', undefined, { timeout: 5000 }));
        await waitFor(() => expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: ru('billing.limit.featureTitle') })));
        expect(mockShowToast).not.toHaveBeenCalledWith(expect.anything(), 'error');
    });

    test('promotions switched off meanwhile: the reason of the server, not a code', async () => {
        rows = [promotion({ is_active: false })];
        const message = 'Раздел «Акции» выключен. Владелец может включить его в «Настройки → Разделы».';
        writeError = new ApiError(message, 409, { ok: false, error: 'section_off', message, section: 'promotions' });
        renderScreen();
        fireEvent.press(await screen.findByTestId('promotion-toggle-p1', undefined, { timeout: 5000 }));
        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(message, 'error'));
    });

    test.each([
        ['with the count', 3, 'Удалить акцию? Записавшиеся до выключения раздела «Акции» потеряют обещанную скидку. Таких будущих записей в филиале: 3. '],
        ['count not read', null, 'Удалить акцию? Записавшиеся до выключения раздела «Акции» потеряют обещанную скидку. '],
        ['nobody booked', 0, 'Удалить акцию? '],
    ])('deleting a promotion stopped with the section says who loses the discount: %s', async (_name, promised, start) => {
        rows = [promotion({ is_active: false, promised_bookings: promised })];
        renderScreen();
        fireEvent.press(await screen.findByTestId('promotion-delete-p1', undefined, { timeout: 5000 }));
        await waitFor(() => expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({
            message: `${start}Изменение коснётся будущих визитов; уже оплаченные визиты не меняются.`,
        })));
    });

    test('a failed delete shows a human text', async () => {
        writeError = new ApiError('internal', 500, { ok: false, error: 'internal', message: 'internal' });
        renderScreen();
        fireEvent.press(await screen.findByTestId('promotion-delete-p1', undefined, { timeout: 5000 }));
        await waitFor(() => expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({
            message: 'Удалить акцию? Изменение коснётся будущих визитов; уже оплаченные визиты не меняются.',
        })));
        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(expect.any(String), 'error'));
        const [text] = mockShowToast.mock.calls.find(([, kind]) => kind === 'error')!;
        expect(text).not.toBe('internal');
    });

    test('back with unsaved changes asks before leaving the form; «Продолжить» keeps it', async () => {
        renderScreen();
        fireEvent.press(await screen.findByText('Седьмой визит', undefined, { timeout: 5000 }));
        expect(screen.getByText('Изменение коснётся будущих визитов; уже оплаченные визиты не меняются.')).toBeTruthy();
        expect(screen.getByTestId('promotion-visit-count').props.value).toBe('7');
        fireEvent.changeText(screen.getByTestId('promotion-visit-count'), '9');

        mockConfirm.mockResolvedValueOnce(false);
        const preventDefault = jest.fn();
        await act(async () => { beforeRemove?.({ preventDefault }); });
        expect(preventDefault).toHaveBeenCalled();
        expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Не сохранять изменения?' }));
        expect(screen.getByTestId('promotion-form')).toBeTruthy();

        await act(async () => { beforeRemove?.({ preventDefault }); });
        await waitFor(() => expect(screen.queryByTestId('promotion-form')).toBeNull());
        expect(writes()).toHaveLength(0);
    });

    test('back without changes closes the form without a question', async () => {
        renderScreen();
        fireEvent.press(await screen.findByText('Седьмой визит', undefined, { timeout: 5000 }));
        await act(async () => { beforeRemove?.({ preventDefault: jest.fn() }); });
        await waitFor(() => expect(screen.queryByTestId('promotion-form')).toBeNull());
        expect(mockConfirm).not.toHaveBeenCalled();
    });
});

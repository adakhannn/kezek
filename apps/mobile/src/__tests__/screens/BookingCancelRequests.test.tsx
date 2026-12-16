/**
 * «Не смогу принять» and «Кто может отменять записи клиентов» in the app (docs/BOOKING_CANCELLATION.md): the team's
 * block on a booking, the list on the business tab and the owner's setting, through the website's routes.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@shared-client/api';
import type { BookingHistoryActionsDto, BookingHistoryDto, BookingHistoryRequestDto } from '@shared-client/types';

import BookingTeamActions from '../../components/BookingTeamActions';
import { bookingHistoryEn } from '../../i18n/dictionaries/bookingHistory.en';
import { bookingHistoryKy } from '../../i18n/dictionaries/bookingHistory.ky';
import { bookingHistoryRu } from '../../i18n/dictionaries/bookingHistory.ru';
import { apiRequest } from '../../lib/api';
import OpenCancelRequestsSection from '../../screens/dashboard/OpenCancelRequestsSection';
import { BookingCancelSettingsSection } from '../../screens/manage/catalog/BookingCancelSettingsSection';
import { resetCurrentBusiness } from '../../screens/manage/currentBusiness';
import { createTestQueryClient } from '../testQueryClient';

const mockToast = jest.fn();
jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockToast }) }));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const request: BookingHistoryRequestDto = { id: 'request-1', at: '2034-01-01T05:00:00Z', staff_name: 'Айгуль', mine: false, reason_code: 'master_unavailable', reason_text: null };
const history = (actions: Partial<BookingHistoryActionsDto>, open: BookingHistoryRequestDto | null = null): BookingHistoryDto => ({
    created_at: '2034-01-01T05:00:00Z', events: [], request: open,
    actions: { can_cancel: false, can_request: false, can_withdraw: false, can_decide: false, ...actions },
});
const show = (element: React.ReactElement) => render(<QueryClientProvider client={createTestQueryClient()}>{element}</QueryClientProvider>);
const posted = () => api.mock.calls.filter(([, init]) => init?.method === 'POST' && !String(init.body).includes('biz')).map(([url, init]) => [url, JSON.parse(String(init!.body))]);
const answerHistory = (dto: BookingHistoryDto) => api.mockImplementation(async (url) => (String(url).endsWith('/history') ? { ok: true, data: dto } : { ok: true }) as never);

beforeEach(() => {
    jest.clearAllMocks();
    resetCurrentBusiness();
});

describe('the booking', () => {
    test('a master asks with a reason in their own words', async () => {
        answerHistory(history({ can_request: true }));
        show(<BookingTeamActions bookingId="b-1" startAt="2034-01-02T05:00:00Z" />);
        fireEvent.press(await screen.findByTestId('booking-request-open'));
        expect(screen.getByText(/клиент ничего не узнает/)).toBeTruthy();
        expect(screen.getByText('Не смогу в это время')).toBeTruthy();
        expect(screen.getByText('Не отправлять')).toBeTruthy();
        fireEvent.press(screen.getByTestId('cancel-reason-master_unavailable'));
        fireEvent.press(screen.getByTestId('cancel-reason-submit'));
        await waitFor(() => expect(posted()).toEqual([['/api/bookings/b-1/cancel-request', { action: 'request', reason_code: 'master_unavailable' }]]));
        // The block reads the booking again after the answer.
        await waitFor(() => expect(api.mock.calls.filter(([url]) => String(url).endsWith('/history')).length).toBeGreaterThan(1));
    });

    test('a sent request can be taken back', async () => {
        answerHistory(history({ can_withdraw: true }, { ...request, mine: true }));
        show(<BookingTeamActions bookingId="b-1" startAt="2034-01-02T05:00:00Z" />);
        fireEvent.press(await screen.findByTestId('booking-request-withdraw'));
        await waitFor(() => expect(posted()).toEqual([['/api/bookings/b-1/cancel-request', { action: 'withdraw' }]]));
    });

    test('a manager keeps the booking; a refusal is told', async () => {
        const refusal = new ApiError('refused', 409, { message: 'По этой записи уже решили, или она изменилась. Обновите страницу.' });
        api.mockImplementation(async (url) => {
            if (String(url).endsWith('/history')) return { ok: true, data: history({ can_decide: true, can_cancel: true }, request) } as never;
            throw refusal;
        });
        show(<BookingTeamActions bookingId="b-1" startAt="2034-01-02T05:00:00Z" ownCancel={false} />);
        expect(await screen.findByText('Айгуль не сможет принять')).toBeTruthy();
        expect(screen.getByText('Причина: Не смогу в это время')).toBeTruthy();
        fireEvent.press(screen.getByTestId('booking-request-decline'));
        await waitFor(() => expect(mockToast).toHaveBeenCalledWith(expect.any(String), 'error'));
        expect(posted()).toEqual([['/api/bookings/b-1/cancel-request', { action: 'decline', request_id: 'request-1' }]]);
    });

    test('a manager cancels: the ready-made reason is already picked, typed words are not carried over', async () => {
        answerHistory(history({ can_decide: true, can_cancel: true }, request));
        const first = show(<BookingTeamActions bookingId="b-1" startAt="2034-01-02T05:00:00Z" />);
        fireEvent.press(await screen.findByTestId('booking-request-accept'));
        expect(screen.queryByTestId('booking-team-cancel')).toBeNull();
        fireEvent.press(screen.getByTestId('cancel-reason-submit'));
        await waitFor(() => expect(posted()).toEqual([['/api/bookings/b-1/cancel-request', { action: 'accept', request_id: 'request-1', reason_code: 'master_unavailable' }]]));
        first.unmount();

        answerHistory(history({ can_decide: true }, { ...request, reason_code: 'other', reason_text: 'Семейные дела' }));
        show(<BookingTeamActions bookingId="b-2" startAt="2034-01-02T05:00:00Z" />);
        expect(await screen.findByText('Причина: Семейные дела')).toBeTruthy();
        fireEvent.press(screen.getByTestId('booking-request-accept'));
        expect(screen.getByTestId('cancel-reason-other').props.accessibilityState.checked).toBe(false);
    });

    test('a master cancels when the owner allows it, except where the screen has its own button', async () => {
        answerHistory(history({ can_cancel: true }));
        const first = show(<BookingTeamActions bookingId="b-1" startAt="2034-01-02T05:00:00Z" />);
        fireEvent.press(await screen.findByTestId('booking-team-cancel'));
        fireEvent.press(screen.getByTestId('cancel-reason-mistake'));
        fireEvent.press(screen.getByTestId('cancel-reason-submit'));
        await waitFor(() => expect(posted()).toEqual([['/api/bookings/b-1/cancel', { reason_code: 'mistake' }]]));
        first.unmount();
        api.mockClear();
        show(<BookingTeamActions bookingId="b-1" startAt="2034-01-02T05:00:00Z" ownCancel={false} />);
        await waitFor(() => expect(api).toHaveBeenCalled());
        expect(screen.queryByTestId('booking-team-actions')).toBeNull();
    });

    test('an older server says nothing about actions: no block', async () => {
        answerHistory({ created_at: '2034-01-01T05:00:00Z', events: [] });
        show(<BookingTeamActions bookingId="b-1" startAt="2034-01-02T05:00:00Z" />);
        await waitFor(() => expect(api).toHaveBeenCalled());
        expect(screen.queryByTestId('booking-team-actions')).toBeNull();
    });
});

test('the business tab lists what waits for a decision and opens the booking', async () => {
    const row = {
        id: 'request-1', booking_id: 'b-1', at: '2034-01-01T05:00:00Z', start_at: '2034-01-02T04:00:00Z', end_at: '2034-01-02T05:00:00Z',
        client_name: 'Нурия', staff_name: 'Айгуль', branch_name: 'Центр', service_name_ru: 'Стрижка', service_name_ky: null, service_name_en: null,
        reason_code: 'business_closed', reason_text: null, can_decide: true, mine: false,
    };
    api.mockResolvedValue({ ok: true, requests: [row, { ...row, id: 'own', booking_id: 'b-2', can_decide: false, mine: true }] } as never);
    const onOpen = jest.fn();
    show(<OpenCancelRequestsSection bizId="biz-1" timezone="Asia/Bishkek" onOpenBooking={onOpen} />);
    expect(await screen.findByText('Мастера не смогут принять (1)')).toBeTruthy();
    expect(api).toHaveBeenCalledWith('/api/bookings/cancel-requests?biz_id=biz-1');
    expect(screen.getByText(/10:00–11:00/)).toBeTruthy();
    expect(screen.getByText(/Айгуль · Стрижка · Нурия/)).toBeTruthy();
    fireEvent.press(screen.getByTestId('cancel-request-b-1'));
    expect(onOpen).toHaveBeenCalledWith('b-1');
});

describe('the setting', () => {
    const ENDPOINT = '/api/dashboard/booking-cancel-setting';
    const serve = (read: object, write: () => Promise<object>) => api.mockImplementation(async (url, init) => {
        if (url !== ENDPOINT) return { ok: true } as never;
        return (init?.method === 'PUT' ? write() : read) as never;
    });

    test('the owner changes it with one tap; a refused save goes back and says why', async () => {
        serve({ ok: true, cancel_by: 'managers', can_edit: true }, async () => ({ ok: true, cancel_by: 'masters', can_edit: true }));
        show(<BookingCancelSettingsSection bizId="biz-1" />);
        fireEvent.press(await screen.findByTestId('settings-booking-cancel-masters'));
        await waitFor(() => expect(api).toHaveBeenCalledWith(ENDPOINT, { method: 'PUT', body: '{"cancel_by":"masters"}', headers: { 'X-Kezek-Biz-Id': 'biz-1' } }));
        await waitFor(() => expect(screen.getByTestId('settings-booking-cancel-masters').props.accessibilityState).toMatchObject({ disabled: false }));
        serve({}, async () => { throw new ApiError('refused', 403, { message: 'Кто отменяет записи клиентов, решает только владелец.' }); });
        fireEvent.press(screen.getByTestId('settings-booking-cancel-managers'));
        expect(await screen.findByText(/решает только владелец/)).toBeTruthy();
    });

    test('read-only for others, absent on an older server', async () => {
        serve({ ok: true, cancel_by: 'managers', can_edit: false }, async () => ({}));
        const first = show(<BookingCancelSettingsSection bizId="biz-1" />);
        expect(await screen.findByText('Изменить может только владелец.')).toBeTruthy();
        first.unmount();
        api.mockImplementation(async (url) => {
            if (url !== ENDPOINT) return { ok: true } as never;
            throw new ApiError('not found', 404, null);
        });
        show(<BookingCancelSettingsSection bizId="biz-1" />);
        await waitFor(() => expect(api).toHaveBeenLastCalledWith(ENDPOINT, expect.anything()));
        await waitFor(() => expect(screen.queryByTestId('settings-booking-cancel')).toBeNull());
    });
});

test('every word is translated', () => {
    const keys = Object.keys(bookingHistoryRu).filter((key) => key.startsWith('cancelRequest.') || key.startsWith('bookingHistory.kind.cancel_'));
    expect(keys.length).toBeGreaterThan(30);
    const ru = bookingHistoryRu as Record<string, string>;
    for (const dictionary of [bookingHistoryKy, bookingHistoryEn] as Record<string, string>[]) {
        for (const key of keys) expect([key, !!dictionary[key] && dictionary[key] !== ru[key]]).toEqual([key, true]);
    }
});

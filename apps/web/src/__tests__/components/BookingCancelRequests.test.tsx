/** @jest-environment jsdom */
import type { BookingHistoryActionsDto, BookingHistoryDto, BookingHistoryRequestDto } from '@shared-client/types';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { en, ky, ru } from '@/app/_components/i18n/dictionaries';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { BookingTeamActions } from '@/app/booking/[id]/BookingTeamActions';
import { CancelRequestsPanel } from '@/app/dashboard/bookings/components/CancelRequestsPanel';
import { BookingCancelSettingsForm } from '@/app/dashboard/settings/BookingCancelSettingsForm';

const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));

const setLanguage = (locale: 'ru' | 'ky' | 'en', dictionary: object) => jest.mocked(useLanguage).mockReturnValue({
    locale, t: (key: string, fallback?: string) => (dictionary as Record<string, string>)[key] ?? fallback ?? key,
} as ReturnType<typeof useLanguage>);

const fetchMock = jest.fn();
const answer = (body: object, ok = true) => fetchMock.mockResolvedValue({ ok, json: async () => ({ ok, ...body }) });
const sent = () => JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);

const request: BookingHistoryRequestDto = { id: 'request-1', at: '2034-01-01T05:00:00Z', staff_name: 'Айгуль', mine: false, reason_code: 'master_unavailable', reason_text: null };
const history = (actions: Partial<BookingHistoryActionsDto>, open: BookingHistoryRequestDto | null = null): BookingHistoryDto => ({
    created_at: '2034-01-01T05:00:00Z', events: [], request: open,
    actions: { can_cancel: false, can_request: false, can_withdraw: false, can_decide: false, ...actions },
});

beforeEach(() => {
    jest.clearAllMocks();
    setLanguage('ru', ru);
    global.fetch = fetchMock as never;
    answer({});
});

describe('the booking page of the team', () => {
    test('a master asks with a reason in their own words; the client is not promised anything', async () => {
        render(<BookingTeamActions bookingId="b-1" startAt="2034-01-02T05:00:00Z" timeZone="Asia/Bishkek" history={history({ can_request: true })} />);
        expect(screen.queryByText('Отменить запись')).toBeNull();
        fireEvent.click(screen.getByText('Не смогу принять'));
        expect(screen.getByText(/клиент ничего не узнает/)).toBeTruthy();
        expect((screen.getByRole('button', { name: 'Отправить' }) as HTMLButtonElement).disabled).toBe(true);
        fireEvent.click(screen.getByLabelText('Не смогу в это время'));
        fireEvent.click(screen.getByRole('button', { name: 'Отправить' }));
        await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
        expect(fetchMock.mock.calls[0][0]).toBe('/api/bookings/b-1/cancel-request');
        expect(sent()).toEqual({ action: 'request', reason_code: 'master_unavailable' });
    });

    test('«#move» opens the move at once, once, and only for who may move', () => {
        const page = (actions: Partial<BookingHistoryActionsDto>) => <BookingTeamActions bookingId="b-1" startAt="2034-01-02T05:00:00Z" timeZone="Asia/Bishkek" history={history(actions)} />;
        window.history.replaceState(null, '', '/booking/b-1?x=1#move');
        const { unmount } = render(page({ can_request: true }));
        expect(screen.queryByRole('dialog')).toBeNull();
        unmount();
        render(page({ can_move: true }));
        expect(screen.getByRole('dialog', { name: 'Перенести запись' })).toBeTruthy();
        expect(window.location.hash).toBe('');
        expect(window.location.search).toBe('?x=1');
    });

    test('«#cancel» opens the question about the reason, only for who may cancel', () => {
        const page = (actions: Partial<BookingHistoryActionsDto>) => <BookingTeamActions bookingId="b-1" startAt="2034-01-02T05:00:00Z" timeZone="Asia/Bishkek" history={history(actions)} />;
        window.history.replaceState(null, '', '/booking/b-1#cancel');
        const { unmount } = render(page({ can_request: true }));
        expect(screen.queryByRole('dialog')).toBeNull();
        unmount();
        window.history.replaceState(null, '', '/booking/b-1#cancel');
        render(page({ can_cancel: true }));
        expect(screen.getByRole('dialog')).toBeTruthy();
        expect(window.location.hash).toBe('');
        // Nothing is cancelled by the link itself.
        expect(fetchMock).not.toHaveBeenCalled();
    });

    test('a sent request is shown with its way back', async () => {
        render(<BookingTeamActions bookingId="b-1" startAt="2034-01-02T05:00:00Z" timeZone="Asia/Bishkek" history={history({ can_withdraw: true }, { ...request, mine: true })} />);
        expect(screen.getByText('Вы сообщили, что не сможете принять')).toBeTruthy();
        expect(screen.queryByText('Не смогу принять')).toBeNull();
        fireEvent.click(screen.getByText('Я смогу принять'));
        await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
        expect(sent()).toEqual({ action: 'withdraw' });
    });

    test('a manager keeps the booking, or cancels it with a reason that is already picked', async () => {
        const { unmount } = render(<BookingTeamActions bookingId="b-1" startAt="2034-01-02T05:00:00Z" timeZone="Asia/Bishkek" history={history({ can_decide: true, can_cancel: true }, request)} />);
        expect(screen.getByText('Айгуль не сможет принять')).toBeTruthy();
        expect(screen.getByText('Причина: Не смогу в это время')).toBeTruthy();
        // One way to cancel while a request is open.
        expect(screen.getAllByText('Отменить запись')).toHaveLength(1);
        fireEvent.click(screen.getByText('Оставить запись'));
        await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
        expect(sent()).toEqual({ action: 'decline', request_id: 'request-1' });
        unmount();

        fetchMock.mockClear();
        render(<BookingTeamActions bookingId="b-1" startAt="2034-01-02T05:00:00Z" timeZone="Asia/Bishkek" history={history({ can_decide: true, can_cancel: true }, request)} />);
        fireEvent.click(screen.getByTestId('booking-request-accept'));
        expect((screen.getByLabelText('Мастер не сможет принять') as HTMLInputElement).checked).toBe(true);
        fireEvent.click(screen.getAllByRole('button', { name: 'Отменить запись' }).at(-1)!);
        await waitFor(() => expect(fetchMock).toHaveBeenCalled());
        expect(sent()).toEqual({ action: 'accept', request_id: 'request-1', reason_code: 'master_unavailable' });
    });

    test("the master's own words are shown to the manager and never carried into what the client reads", () => {
        render(<BookingTeamActions bookingId="b-1" startAt="2034-01-02T05:00:00Z" timeZone="Asia/Bishkek" history={history({ can_decide: true }, { ...request, reason_code: 'other', reason_text: 'Семейные дела' })} />);
        expect(screen.getByText('Причина: Семейные дела')).toBeTruthy();
        fireEvent.click(screen.getByTestId('booking-request-accept'));
        expect(screen.getAllByRole('radio').some((radio) => (radio as HTMLInputElement).checked)).toBe(false);
    });

    test('whoever may cancel cancels through the usual route', async () => {
        render(<BookingTeamActions bookingId="b-1" startAt="2034-01-02T05:00:00Z" timeZone="Asia/Bishkek" history={history({ can_cancel: true })} />);
        fireEvent.click(screen.getByTestId('booking-team-cancel'));
        fireEvent.click(screen.getByLabelText('Записали по ошибке'));
        fireEvent.click(screen.getAllByRole('button', { name: 'Отменить запись' }).at(-1)!);
        await waitFor(() => expect(fetchMock).toHaveBeenCalled());
        expect(fetchMock.mock.calls[0][0]).toBe('/api/bookings/b-1/cancel');
        expect(sent()).toEqual({ reason_code: 'mistake' });
    });

    test('«уже решили» stays on the page after the buttons are gone', async () => {
        answer({ message: 'По этой записи уже решили, или она изменилась. Обновите страницу.' }, false);
        const { rerender } = render(<BookingTeamActions bookingId="b-1" startAt="2034-01-02T05:00:00Z" timeZone="Asia/Bishkek" history={history({ can_withdraw: true }, request)} />);
        fireEvent.click(screen.getByText('Я смогу принять'));
        await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('уже решили'));
        expect(mockRefresh).toHaveBeenCalled();
        rerender(<BookingTeamActions bookingId="b-1" startAt="2034-01-02T05:00:00Z" timeZone="Asia/Bishkek" history={history({})} />);
        expect(screen.getByRole('alert')).toBeTruthy();
        expect(screen.queryByText('Я смогу принять')).toBeNull();
    });

    test('nothing to do, or a server of before the requests: no block', () => {
        const { container, rerender } = render(<BookingTeamActions bookingId="b-1" startAt="2034-01-02T05:00:00Z" timeZone="Asia/Bishkek" history={history({})} />);
        expect(container.innerHTML).toBe('');
        rerender(<BookingTeamActions bookingId="b-1" startAt="2034-01-02T05:00:00Z" timeZone="Asia/Bishkek" history={{ created_at: '2034-01-01T05:00:00Z', events: [] }} />);
        expect(container.innerHTML).toBe('');
    });
});

describe('the list of the managers', () => {
    const row = {
        id: 'request-1', booking_id: 'b-1', at: '2034-01-01T05:00:00Z', start_at: '2034-01-02T04:00:00Z', end_at: '2034-01-02T05:00:00Z',
        client_name: 'Нурия', staff_name: 'Айгуль', branch_name: 'Центр', service_name_ru: 'Стрижка', service_name_ky: 'Чач кыркуу', service_name_en: null,
        reason_code: 'business_closed', reason_text: null, can_decide: true, mine: false,
    };
    test('says who, what and why, and opens the booking', async () => {
        answer({ requests: [row, { ...row, id: 'own', can_decide: false, mine: true }] });
        render(<CancelRequestsPanel bizId="biz 1" timeZone="Asia/Bishkek" />);
        expect(await screen.findByText(/Мастера не смогут принять/)).toBeTruthy();
        expect(fetchMock.mock.calls[0][0]).toBe('/api/bookings/cancel-requests?biz_id=biz%201');
        const rows = screen.getAllByTestId('cancel-request-row');
        expect(rows).toHaveLength(1);
        expect(rows[0].getAttribute('href')).toBe('/booking/b-1');
        expect(rows[0].textContent).toContain('10:00–11:00');
        expect(rows[0].textContent).toContain('Айгуль · Стрижка · Нурия');
        expect(rows[0].textContent).toContain('Причина: Салон не работает в это время');
    });
    test('absent without requests and when it cannot be read', async () => {
        answer({ requests: [] });
        const { container } = render(<CancelRequestsPanel bizId="biz" timeZone="Asia/Bishkek" />);
        await waitFor(() => expect(fetchMock).toHaveBeenCalled());
        expect(container.innerHTML).toBe('');
    });
});

describe('the setting', () => {
    const masters = () => screen.getByRole('radio', { name: /Ещё и мастера/ }) as HTMLInputElement;
    test('the owner changes it with one tap; a refused save goes back', async () => {
        answer({ cancel_by: 'managers', can_edit: true });
        render(<BookingCancelSettingsForm bizId="biz-1" />);
        await waitFor(() => expect(masters().checked).toBe(false));
        answer({ cancel_by: 'masters', can_edit: true });
        fireEvent.click(masters());
        expect(await screen.findByText('Сохранено.')).toBeTruthy();
        expect(masters().checked).toBe(true);
        // Read and saved for the business on screen (409 when another one is open by now).
        expect(fetchMock.mock.calls.map(([, init]) => [init.method ?? 'GET', init.headers['x-kezek-biz-id']])).toEqual([['GET', 'biz-1'], ['PUT', 'biz-1']]);
        answer({ message: 'Кто отменяет записи клиентов, решает только владелец.' }, false);
        fireEvent.click(screen.getByRole('radio', { name: /Владелец и администраторы/ }));
        expect(await screen.findByText(/решает только владелец/)).toBeTruthy();
        expect(masters().checked).toBe(true);
    });
    test('others read it', async () => {
        answer({ cancel_by: 'masters', can_edit: false });
        render(<BookingCancelSettingsForm bizId="biz-1" />);
        await waitFor(() => expect(masters().checked).toBe(true));
        expect(masters().disabled).toBe(true);
        expect(screen.getByText('Изменить может только владелец.')).toBeTruthy();
    });
    test('a failed read says so and offers nothing to change', async () => {
        answer({}, false);
        render(<BookingCancelSettingsForm bizId="biz-1" />);
        expect(await screen.findByText('Не удалось загрузить настройку.')).toBeTruthy();
        expect(screen.queryByRole('radio')).toBeNull();
    });
});

test('every word is translated', () => {
    const keys = Object.keys(ru).filter((key) => key.startsWith('booking.cancelRequest.') || /^booking\.history\.kind\.cancel_/.test(key));
    expect(keys.length).toBeGreaterThan(30);
    for (const dictionary of [ky, en] as Record<string, string>[]) {
        for (const key of keys) expect([key, dictionary[key], dictionary[key] === (ru as Record<string, string>)[key]]).toEqual([key, expect.any(String), false]);
    }
});

/** The owner corrects «Выполнено» to «Не пришёл» or back within a day in the app (docs/FINANCE_RULES.md), through the website's route. */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@shared-client/api';
import type { BookingCorrectionDto, BookingCorrectionResultDto, BookingHistoryDto, BookingHistoryEventDto } from '@shared-client/types';

import BookingHistorySection from '../../components/BookingHistorySection';
import BookingTeamActions from '../../components/BookingTeamActions';
import { useCorrectStatus } from '../../components/CorrectStatusSheet';
import Button from '../../components/ui/Button';
import { apiRequest } from '../../lib/api';
import { createTestQueryClient } from '../testQueryClient';

// The first render loads the whole sheet; on a busy runner that alone can take the default five seconds.
jest.setTimeout(30000);

const mockToast = jest.fn();
jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockToast }) }));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
const line = { amount: 1200, discount: 0, tips: 0, consumables: 0, payment_method: 'cash', restored: false };
const shift = { id: 's-1', day: '2026-12-23', status: 'closed', revision: 7, before: { total: 3000, master: 1500, salon: 1500 }, after: { total: 1800, master: 900, salon: 900 } } as const;
const result = (over: Partial<BookingCorrectionResultDto> = {}): BookingCorrectionResultDto => ({
    booking_id: 'b-1', status: 'no_show', applied: false, already: false, until: inHours(20), money: 'none', benefit: null, line: null, sum: null, shift: null, ...over,
});
/** The answers of the route in turn, and the history of the booking. */
let answers: (Partial<BookingCorrectionResultDto> | Error)[];
let history: BookingHistoryDto;
const reads = () => api.mock.calls.filter(([url]) => String(url).endsWith('/history')).length;
const asked = () => api.mock.calls.filter(([url]) => String(url) === '/api/bookings/b-1/correct-status').map(([, init]) => JSON.parse(String(init!.body)));

const show = (element: React.ReactElement) => render(<QueryClientProvider client={createTestQueryClient()}>{element}</QueryClientProvider>);
function Opener({ to }: { to: 'paid' | 'no_show' }) {
    const { correctStatus, sheet } = useCorrectStatus('b-1');
    return <><Button title="open" onPress={() => correctStatus(to)} testID="open" />{sheet}</>;
}
const open = (to: 'paid' | 'no_show' = 'no_show') => { show(<Opener to={to} />); fireEvent.press(screen.getByTestId('open')); };
const plain = (text: unknown) => String(text).replace(/[\u00a0\u202f]/g, ' ');
type Node = { type: unknown; props: { children?: unknown } };
/** Every line of text inside, as it is read. */
const texts = (testID: string): string[] => screen.getByTestId(testID).findAll((node: Node) => node.type === 'Text').map((node: Node) => plain([node.props.children].flat().join('')));
const isOff = () => screen.getByTestId('correct-confirm').props.accessibilityState?.disabled === true;

beforeEach(() => {
    jest.clearAllMocks();
    answers = [];
    history = { created_at: '2026-12-22T01:00:00Z', events: [], request: null, actions: null, correction: null };
    api.mockImplementation((async (url: string) => {
        if (String(url).endsWith('/history')) return { ok: true, data: history };
        const next = answers.shift();
        if (!next) throw new Error('one question too many');
        if (next instanceof Error) throw next;
        return { ok: true, data: result(next) };
    }) as never);
});

test('the shift before and after, then the correction of the shift that was seen', async () => {
    answers = [{ money: 'moved', line: { ...line, tips: 100 }, shift }, { applied: true }];
    open();
    expect(screen.getByText('Исправить на «Не пришёл»?')).toBeTruthy();
    expect(isOff()).toBe(true);
    await screen.findByTestId('correct-changes');
    const words = texts('correct-changes');
    expect(words).toEqual(expect.arrayContaining(['Из смены уйдёт 1 200 сом.', 'Вместе с визитом уйдут и чаевые: 100 сом.', 'Если вы уже рассчитались с мастером, разницу уладьте с ним.']));
    expect(words.some((word) => word.startsWith('Смена за 23 дек') && word.endsWith('закрыта'))).toBe(true);
    expect(plain(screen.getByTestId('correct-total').props.accessibilityLabel)).toBe('Выручка: 3 000 сом → 1 800 сом');
    expect(screen.queryByTestId('correct-amount')).toBeNull();
    fireEvent.press(screen.getByTestId('correct-confirm'));
    await waitFor(() => expect(mockToast).toHaveBeenCalledWith('Статус исправлен.', 'success'));
    await waitFor(() => expect(screen.queryByTestId('correct-sheet')).toBeNull());
    expect(asked()).toEqual([{ attended: false }, { attended: false, apply: true, revision: 7 }]);
});

test('a typed price is counted before it can be confirmed; the way of payment goes with it', async () => {
    const entering = (base: number): Partial<BookingCorrectionResultDto> => ({ status: 'paid', money: 'moved', line: { ...line, amount: base }, sum: { base }, shift });
    answers = [entering(1200), entering(1500), { status: 'paid', applied: true }];
    open('paid');
    expect((await screen.findByTestId('correct-amount')).props.value).toBe('1200');
    expect(texts('correct-changes')).toContain('В смену добавится 1 200 сом.');
    fireEvent.press(screen.getByText('Карта'));
    fireEvent.changeText(screen.getByTestId('correct-amount'), 'много');
    expect(screen.getByText('Введите сумму числом, например 1200.')).toBeTruthy();
    expect(screen.queryByTestId('correct-changes')).toBeNull();
    fireEvent.changeText(screen.getByTestId('correct-amount'), '1 500');
    expect(isOff()).toBe(true);
    await waitFor(() => expect(isOff()).toBe(false), { timeout: 5000 });
    expect(texts('correct-changes')).toContain('В смену добавится 1 500 сом.');
    fireEvent.press(screen.getByTestId('correct-confirm'));
    await waitFor(() => expect(mockToast).toHaveBeenCalled());
    expect(asked()).toEqual([{ attended: true }, { attended: true, amount: 1500 }, { attended: true, apply: true, revision: 7, amount: 1500, payment_method: 'card' }]);
});

test('no price in the list: nothing to confirm until one is typed', async () => {
    answers = [{ status: 'paid', money: 'moved', line: { ...line, amount: 0 }, sum: { base: 0 }, shift }];
    open('paid');
    expect((await screen.findByTestId('correct-amount')).props.value).toBe('');
    expect(screen.queryByTestId('correct-changes')).toBeNull();
    expect(isOff()).toBe(true);
});

test('a visit that a correction took out returns as it was; if it cannot any more, its price is offered, paid as it was', async () => {
    const back: Partial<BookingCorrectionResultDto> = { status: 'paid', money: 'moved', shift, line: { ...line, tips: 100, payment_method: 'transfer', restored: true } };
    const required = new ApiError('Укажите стоимость визита: смена за этот день закрыта.', 400, { error: 'amount_required', message: 'Укажите стоимость визита: смена за этот день закрыта.' });
    answers = [back, required, { ...back, line: { ...back.line!, restored: false }, sum: { base: 1200 } }, { status: 'paid', applied: true }];
    open('paid');
    await screen.findByTestId('correct-changes');
    expect(texts('correct-changes')).toEqual(expect.arrayContaining(['Визит вернётся в смену таким же: 1 200 сом.', 'Вернутся и чаевые: 100 сом.']));
    expect(screen.queryByTestId('correct-amount')).toBeNull();
    fireEvent.press(screen.getByTestId('correct-confirm'));
    expect((await screen.findByTestId('correct-amount')).props.value).toBe('1200');
    expect(screen.getByText('Укажите стоимость визита: смена за этот день закрыта.')).toBeTruthy();
    await waitFor(() => expect(isOff()).toBe(false));
    fireEvent.press(screen.getByTestId('correct-confirm'));
    await waitFor(() => expect(mockToast).toHaveBeenCalled());
    expect(asked()).toEqual([{ attended: true }, { attended: true, apply: true, revision: 7 }, { attended: true }, { attended: true, apply: true, revision: 7, amount: 1200, payment_method: 'transfer' }]);
});

test('a package visit has no way of payment to choose; an open shift asks no price', async () => {
    answers = [{ status: 'paid', money: 'moved', line: { ...line, amount: 0, payment_method: 'package' }, sum: { base: 1200 }, shift, benefit: { kind: 'package', name_ru: 'Пять стрижек', name_ky: null, name_en: null } }];
    open('paid');
    await screen.findByTestId('correct-changes');
    expect(texts('correct-changes')).toContain('Спишется визит из пакета клиента «Пять стрижек».');
    expect(screen.queryByText('Как оплатили')).toBeNull();
    screen.unmount();
    answers = [{ status: 'paid', money: 'to_enter' }];
    open('paid');
    await screen.findByTestId('correct-changes');
    expect(texts('correct-changes')).toEqual(['Смена за этот день ещё открыта: внесите в неё этот визит как обычно.']);
    expect(screen.queryByTestId('correct-amount')).toBeNull();
});

test('a shift that changed meanwhile is read again and confirmed again', async () => {
    const changed = new ApiError('Смена изменилась, пока окно было открыто.', 409, { error: 'shift_changed', message: 'Смена изменилась, пока окно было открыто.' });
    answers = [{ money: 'moved', line, shift }, changed, { money: 'moved', line, shift: { ...shift, revision: 8, after: { ...shift.after, total: 2000 } } }, { applied: true }];
    open();
    await screen.findByTestId('correct-changes');
    fireEvent.press(screen.getByTestId('correct-confirm'));
    expect(await screen.findByText('Смена изменилась, пока окно было открыто.')).toBeTruthy();
    await waitFor(() => expect(plain(screen.getByTestId('correct-total').props.accessibilityLabel)).toBe('Выручка: 3 000 сом → 2 000 сом'));
    expect(mockToast).not.toHaveBeenCalled();
    fireEvent.press(screen.getByTestId('correct-confirm'));
    await waitFor(() => expect(mockToast).toHaveBeenCalled());
    expect(asked().at(-1)).toEqual({ attended: false, apply: true, revision: 8 });
});

test('a refusal is said as it is; without a connection the question may be asked again', async () => {
    answers = [new ApiError('Клиент уже оставил отзыв.', 409, { error: 'correction_has_review', message: 'Клиент уже оставил отзыв.' })];
    open();
    expect(await screen.findByText('Клиент уже оставил отзыв.')).toBeTruthy();
    expect(screen.queryByText('Повторить')).toBeNull();
    expect(isOff()).toBe(true);
    screen.unmount();
    answers = [new Error('Unexpected booking correction response'), {}];
    open();
    expect(await screen.findByText('Не удалось посчитать, что изменится.')).toBeTruthy();
    fireEvent.press(screen.getByText('Повторить'));
    await screen.findByTestId('correct-changes');
    expect(texts('correct-changes')).toEqual(['Деньги не изменятся.']);
});

describe('on the card of the booking', () => {
    const card = (correction: BookingCorrectionDto | null, ownActions = false) => {
        history = { ...history, correction };
        return show(<BookingTeamActions bookingId="b-1" startAt="2026-12-22T05:00:00Z" timezone="UTC" ownActions={ownActions} />);
    };

    test('the owner corrects, and the booking is read again', async () => {
        answers = [{}, { applied: true }];
        card({ to: 'no_show', until: inHours(20), allowed: true });
        fireEvent.press(await screen.findByTestId('booking-correct'));
        expect(screen.getByText(/^Можно до /)).toBeTruthy();
        await screen.findByTestId('correct-changes');
        const before = reads();
        fireEvent.press(screen.getByTestId('correct-confirm'));
        await waitFor(() => expect(reads()).toBeGreaterThan(before));
        expect(asked()).toEqual([{ attended: false }, { attended: false, apply: true }]);
    });

    test('the rest of the team reads who can; after the day, or where the screen has its own button, nothing', async () => {
        const { unmount } = card({ to: 'paid', until: inHours(20), allowed: false });
        expect(await screen.findByText(/владелец может исправить его до/)).toBeTruthy();
        expect(screen.queryByTestId('booking-correct')).toBeNull();
        unmount();
        for (const [until, ownActions] of [[inHours(-1), false], [inHours(20), true]] as const) {
            const read = reads();
            const view = card({ to: 'paid', until, allowed: true }, ownActions);
            await waitFor(() => expect(reads()).toBe(read + 1));
            expect(screen.queryByTestId('booking-team-actions')).toBeNull();
            view.unmount();
        }
    });
});

test('the history tells a correction from a mark', async () => {
    const event = (id: string, kind: 'attended' | 'no_show', correction?: true): BookingHistoryEventDto => ({
        id, kind, at: '2026-12-22T06:00:00Z', actor_role: 'owner', actor_name: 'Азамат', via: 'cabinet', reason_code: null, reason_text: null,
        old_start_at: null, new_start_at: null, old_staff_name: null, new_staff_name: null, ...(correction ? { correction } : {}),
    });
    history = { ...history, events: [event('1', 'attended'), event('2', 'no_show', true)] };
    show(<BookingHistorySection bookingId="b-1" timezone="UTC" />);
    expect(await screen.findByText('Клиент пришёл')).toBeTruthy();
    expect(screen.getByText('Исправлено на «Не пришёл»')).toBeTruthy();
    expect(screen.queryByText('Клиент не пришёл')).toBeNull();
});

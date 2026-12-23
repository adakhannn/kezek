/** @jest-environment jsdom */
import type { BookingCorrectionDto, BookingCorrectionResultDto, BookingHistoryDto } from '@shared-client/types';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { ru } from '@/app/_components/i18n/dictionaries';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { BookingHistoryBlock } from '@/app/booking/[id]/BookingHistoryBlock';
import { BookingTeamActions } from '@/app/booking/[id]/BookingTeamActions';
import { QuickActions } from '@/app/dashboard/bookings/components/QuickActions';
import { CorrectStatusDialog } from '@/components/dashboard/CorrectStatusDialog';
import { postBookingCorrection } from '@/lib/bookingCorrectionClient';

const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('@/lib/bookingCorrectionClient', () => ({ postBookingCorrection: jest.fn() }));

const DAY = 86_400_000;
const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
const line = { amount: 1200, discount: 0, tips: 0, consumables: 0, payment_method: 'cash', restored: false };
const shift = { id: 's-1', day: '2026-12-23', status: 'closed', revision: 7, before: { total: 3000, master: 1500, salon: 1500 }, after: { total: 1800, master: 900, salon: 900 } } as const;
const result = (over: Partial<BookingCorrectionResultDto> = {}): BookingCorrectionResultDto => ({
    booking_id: 'b-1', status: 'no_show', applied: false, already: false, until: inHours(20), money: 'none', benefit: null, line: null, sum: null, shift: null, ...over,
});
const answers = (...list: Partial<BookingCorrectionResultDto>[]) => {
    for (const one of list) jest.mocked(postBookingCorrection).mockResolvedValueOnce({ ok: true, data: result(one) });
};
const plain = (text: string | null | undefined) => (text ?? '').replace(/[\u00a0\u202f]/g, ' ');
const submit = () => screen.getByTestId('correct-confirm') as HTMLButtonElement;
const changes = async () => plain((await screen.findByTestId('correct-changes')).textContent);
const open = (to: 'paid' | 'no_show' = 'no_show') => {
    const [onClose, onCorrected] = [jest.fn(), jest.fn()];
    render(<CorrectStatusDialog bookingId="b-1" to={to} onClose={onClose} onCorrected={onCorrected} />);
    return { onClose, onCorrected };
};

beforeEach(() => {
    jest.resetAllMocks();
    jest.mocked(useLanguage).mockReturnValue({ locale: 'ru', t: (key: string, fallback?: string) => (ru as Record<string, string>)[key] ?? fallback ?? key } as ReturnType<typeof useLanguage>);
});

describe('to «Не пришёл»', () => {
    test('the owner sees the closed shift before and after, then corrects the shift they saw', async () => {
        answers({ money: 'moved', line: { ...line, tips: 100 }, shift }, { applied: true });
        const { onCorrected } = open();
        expect(submit().disabled).toBe(true);
        const text = await changes();
        expect(text).toContain('Из смены уйдёт 1 200 сом.');
        expect(text).toContain('Вместе с визитом уйдут и чаевые: 100 сом.');
        expect(text).toContain('закрыта');
        expect(text).toContain('разницу уладьте с ним');
        expect(within(screen.getByTestId('correct-shift')).getAllByRole('definition').map((cell) => plain(cell.textContent))).toEqual(['3 000 сом → 1 800 сом', '1 500 сом → 900 сом', '1 500 сом → 900 сом']);
        expect(screen.queryByTestId('correct-amount')).toBeNull();
        fireEvent.click(submit());
        await waitFor(() => expect(onCorrected).toHaveBeenCalledTimes(1));
        expect(jest.mocked(postBookingCorrection).mock.calls.map((call) => call.slice(0, 2))).toEqual([['b-1', { attended: false }], ['b-1', { attended: false, apply: true, revision: 7 }]]);
    });

    test('no money: only the status, and the visit goes back into the package', async () => {
        answers({ benefit: { kind: 'package', name_ru: 'Пять стрижек', name_ky: null, name_en: null } });
        open();
        expect(await changes()).toBe('Деньги не изменятся.Визит вернётся в пакет клиента «Пять стрижек».');
        expect(screen.queryByTestId('correct-shift')).toBeNull();
        expect(submit().disabled).toBe(false);
    });

    test('a shift that changed meanwhile is read again and confirmed again', async () => {
        answers({ money: 'moved', line, shift });
        jest.mocked(postBookingCorrection).mockResolvedValueOnce({ ok: false, error: 'shift_changed', message: 'Смена изменилась, пока окно было открыто.', retry: false });
        answers({ money: 'moved', line, shift: { ...shift, revision: 8, after: { ...shift.after, total: 2000 } } }, { applied: true });
        const { onCorrected } = open();
        await changes();
        fireEvent.click(submit());
        expect((await screen.findByRole('alert')).textContent).toContain('Смена изменилась');
        await waitFor(() => expect(plain(screen.getByTestId('correct-shift').textContent)).toContain('2 000 сом'));
        expect(onCorrected).not.toHaveBeenCalled();
        fireEvent.click(submit());
        await waitFor(() => expect(onCorrected).toHaveBeenCalled());
        expect(postBookingCorrection).toHaveBeenLastCalledWith('b-1', { attended: false, apply: true, revision: 8 });
    });
});

describe('to «Выполнено» with the shift of the day closed', () => {
    const entering = (base: number): Partial<BookingCorrectionResultDto> => ({
        status: 'paid', money: 'moved', line: { ...line, amount: base }, sum: { base }, shift: { ...shift, before: shift.after, after: { total: 1800 + base, master: 900, salon: 900 } },
    });
    const amount = () => screen.getByTestId('correct-amount') as HTMLInputElement;

    test('the price list is offered; a typed price is counted before it can be confirmed', async () => {
        answers(entering(1200), entering(1500), { status: 'paid', applied: true });
        const { onCorrected } = open('paid');
        expect(await changes()).toContain('В смену добавится 1 200 сом.');
        expect(amount().value).toBe('1200');
        fireEvent.click(screen.getByRole('radio', { name: 'Карта' }));
        fireEvent.change(amount(), { target: { value: '1 500' } });
        expect(submit().disabled).toBe(true);
        await waitFor(() => expect(submit().disabled).toBe(false));
        expect(await changes()).toContain('В смену добавится 1 500 сом.');
        fireEvent.click(submit());
        await waitFor(() => expect(onCorrected).toHaveBeenCalled());
        expect(jest.mocked(postBookingCorrection).mock.calls.map((call) => call[1])).toEqual([
            { attended: true }, { attended: true, amount: 1500 }, { attended: true, apply: true, revision: 7, amount: 1500, payment_method: 'card' },
        ]);
    });

    test('no price in the list, or one that is not a number: nothing to confirm', async () => {
        answers(entering(0), entering(700));
        open('paid');
        expect((await screen.findByTestId<HTMLInputElement>('correct-amount')).value).toBe('');
        expect(screen.queryByTestId('correct-changes')).toBeNull();
        expect(submit().disabled).toBe(true);
        fireEvent.change(amount(), { target: { value: 'семьсот' } });
        expect(screen.getByText('Введите сумму числом, например 1200.')).toBeTruthy();
        expect(submit().disabled).toBe(true);
        fireEvent.change(amount(), { target: { value: '700' } });
        await waitFor(() => expect(submit().disabled).toBe(false));
        expect(postBookingCorrection).toHaveBeenCalledTimes(2);
    });

    test('a visit that a correction took out returns as it was: nothing is asked', async () => {
        answers({ ...entering(1200), sum: null, line: { ...line, tips: 100, payment_method: 'card', restored: true } }, { status: 'paid', applied: true });
        const { onCorrected } = open('paid');
        const text = await changes();
        expect(text).toContain('Визит вернётся в смену таким же: 1 200 сом.');
        expect(text).toContain('Вернутся и чаевые: 100 сом.');
        expect(screen.queryByTestId('correct-amount')).toBeNull();
        fireEvent.click(submit());
        await waitFor(() => expect(onCorrected).toHaveBeenCalled());
        expect(postBookingCorrection).toHaveBeenLastCalledWith('b-1', { attended: true, apply: true, revision: 7 });
    });

    test('it cannot return as it was any more: the price it had is offered, paid as it was', async () => {
        answers({ ...entering(1200), sum: null, line: { ...line, restored: true } });
        jest.mocked(postBookingCorrection).mockResolvedValueOnce({ ok: false, error: 'amount_required', message: 'Укажите стоимость визита: смена за этот день закрыта.', retry: false });
        answers({ ...entering(1500), line: { ...line, amount: 1500, payment_method: 'transfer' } }, { status: 'paid', applied: true });
        const { onCorrected } = open('paid');
        await changes();
        fireEvent.click(submit());
        expect((await screen.findByTestId<HTMLInputElement>('correct-amount')).value).toBe('1500');
        expect(screen.getByRole('alert').textContent).toContain('Укажите стоимость визита');
        expect(screen.getByRole('radio', { name: 'Перевод (Mbank, O!Dengi, QR)' }).getAttribute('aria-checked')).toBe('true');
        expect(onCorrected).not.toHaveBeenCalled();
        fireEvent.click(submit());
        await waitFor(() => expect(onCorrected).toHaveBeenCalled());
        expect(postBookingCorrection).toHaveBeenLastCalledWith('b-1', { attended: true, apply: true, revision: 7, amount: 1500, payment_method: 'transfer' });
    });

    test('a visit of a package has no way of payment to choose', async () => {
        answers({ ...entering(1200), line: { ...line, amount: 0, payment_method: 'package' }, benefit: { kind: 'package', name_ru: 'Пять стрижек', name_ky: null, name_en: null } });
        open('paid');
        expect(await changes()).toContain('Спишется визит из пакета клиента «Пять стрижек».');
        expect(screen.queryByRole('radiogroup')).toBeNull();
    });

    test.each([['entered', 'уже внесены в смену'], ['to_enter', 'внесите в неё этот визит как обычно']] as const)('%s: no price is asked', async (money, words) => {
        answers({ status: 'paid', money });
        open('paid');
        expect(await changes()).toContain(words);
        expect(screen.queryByTestId('correct-amount')).toBeNull();
    });
});

test('a refusal is said as it is; a busy server may be asked again', async () => {
    jest.mocked(postBookingCorrection).mockResolvedValueOnce({ ok: false, error: 'correction_has_review', message: 'Клиент уже оставил отзыв.', retry: false });
    const { unmount } = render(<CorrectStatusDialog bookingId="b-1" to="no_show" onClose={jest.fn()} onCorrected={jest.fn()} />);
    expect((await screen.findByRole('alert')).textContent).toBe('Клиент уже оставил отзыв.');
    expect(screen.queryByText('Повторить')).toBeNull();
    expect(submit().disabled).toBe(true);
    unmount();
    jest.mocked(postBookingCorrection).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    answers({});
    open();
    expect((await screen.findByRole('alert')).textContent).toBe('Не удалось посчитать, что изменится.');
    fireEvent.click(screen.getByText('Повторить'));
    expect(await changes()).toBe('Деньги не изменятся.');
});

describe('where the owner finds it', () => {
    const history = (correction: BookingCorrectionDto | null): BookingHistoryDto => ({ created_at: '2026-12-22T01:00:00Z', events: [], request: null, actions: null, correction });
    const card = (correction: BookingCorrectionDto | null) => render(<BookingTeamActions bookingId="b-1" history={history(correction)} startAt="2026-12-22T05:00:00Z" timeZone="UTC" />);

    test('on the card of the booking: the button of the owner, until when, and the page read again', async () => {
        answers({}, { applied: true });
        card({ to: 'no_show', until: inHours(20), allowed: true });
        expect(screen.getByText(/^Можно до /)).toBeTruthy();
        fireEvent.click(screen.getByTestId('booking-correct'));
        await changes();
        expect(screen.getByRole('dialog', { name: 'Исправить на «Не пришёл»?' })).toBeTruthy();
        fireEvent.click(submit());
        await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
        expect(screen.queryByTestId('correct-sheet')).toBeNull();
    });

    test('the rest of the team reads who can; after the day nobody sees anything', () => {
        const { unmount } = card({ to: 'paid', until: inHours(20), allowed: false });
        expect(screen.queryByTestId('booking-correct')).toBeNull();
        expect(screen.getByTestId('booking-correct-owner').textContent).toContain('владелец может исправить его до');
        unmount();
        for (const correction of [null, { to: 'paid', until: inHours(-1), allowed: true } as const]) {
            const { container, unmount: close } = card(correction);
            expect(container.textContent).toBe('');
            close();
        }
    });

    test('in the list of bookings while the day lasts, on a phone and in the table', async () => {
        answers({}, { applied: true });
        const onCorrected = jest.fn();
        const row = (status: 'paid' | 'no_show' | 'confirmed', until: string | null, compact = false) => render(
            <QuickActions bookingId="b-1" status={status} startAt={new Date(Date.now() - DAY).toISOString()} onConfirm={jest.fn()} onCancel={jest.fn()} onMarkAttendance={jest.fn()} onMoved={jest.fn()} correctableUntil={until} onCorrected={onCorrected} compact={compact} />,
        );
        for (const [status, until] of [['paid', null], ['paid', inHours(-1)], ['confirmed', inHours(5)]] as const) {
            const { unmount } = row(status, until);
            expect(screen.queryByText('Исправить статус')).toBeNull();
            unmount();
        }
        const { unmount } = row('no_show', inHours(5), true);
        expect(screen.getByRole('button', { name: 'Исправить статус' })).toBeTruthy();
        unmount();
        row('paid', inHours(5));
        fireEvent.click(screen.getByTestId('booking-correct'));
        await changes();
        expect(postBookingCorrection).toHaveBeenCalledWith('b-1', { attended: false }, expect.anything());
        fireEvent.click(submit());
        await waitFor(() => expect(onCorrected).toHaveBeenCalled());
    });

    test('the history says it was corrected, not that the client came twice', () => {
        const event = { at: '2026-12-22T06:00:00Z', status_from: null, status_to: null, actor_role: 'owner', actor_name: 'Адахан', source: 'app', reason_code: null, reason_text: null, old_start_at: null, new_start_at: null, old_staff_name: null, new_staff_name: null };
        render(<BookingHistoryBlock timeZone="UTC" history={{ ...history(null), events: [{ ...event, id: 'e-1', kind: 'attended' }, { ...event, id: 'e-2', kind: 'no_show', correction: true }, { ...event, id: 'e-3', kind: 'attended', correction: true }] } as never} />);
        const events = screen.getAllByTestId('booking-history-event').map((item) => item.textContent);
        expect(events[0]).toContain('Клиент пришёл');
        expect(events[1]).toContain('Исправлено на «Не пришёл»');
        expect(events[2]).toContain('Исправлено на «Выполнено»');
        expect(events[2]).toContain('Адахан, владелец');
    });
});

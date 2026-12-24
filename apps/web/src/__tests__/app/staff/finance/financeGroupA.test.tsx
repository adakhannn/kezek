/** @jest-environment jsdom */
import type { StaffDayAhead } from '@shared-client/queueBoard';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';

import { financeRu } from '@/app/_components/i18n/dictionaries/finance.ru';
import { staffRu } from '@/app/_components/i18n/dictionaries/staff.ru';
import { CloseShiftConfirm } from '@/app/staff/finance/components/CloseShiftConfirm';
import { ShiftControls } from '@/app/staff/finance/components/ShiftControls';
import { useFinanceShiftActions } from '@/app/staff/finance/hooks/useFinanceShiftActions';
import { canDeleteShiftItem, checkPermissions } from '@/app/staff/finance/utils/permissions';
import { formatMoney, formatMoneyAmount } from '@/lib/finance/financeFormat';
import { formatHours, formatMinutes, salonShareWithConsumables } from '@/lib/finance/financeTexts';

const dictionary: Record<string, string> = { ...financeRu, ...staffRu };
let mockLocale = 'ru';
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: () => ({ locale: mockLocale, t: (key: string, fallback: string) => dictionary[key] ?? fallback }),
}));
const t = (key: string, fallback: string) => dictionary[key] ?? fallback;
const nbsp = (text: string) => text.replace(/[  ]/g, ' ');

describe('finance money and hours format', () => {
    test('whole som have no decimals, tyiyn have two, in the UI language', () => {
        expect(nbsp(formatMoney(1200, 'ru', t))).toBe('1 200 сом');
        expect(nbsp(formatMoney(0, 'ru', t))).toBe('0 сом');
        expect(nbsp(formatMoneyAmount(1200.5, 'ky'))).toBe('1 200,50');
        expect(formatMoneyAmount(1200.5, 'en')).toBe('1,200.50');
        expect(formatMoneyAmount(Number.NaN, 'ru')).toBe('0');
        // A negative amount takes the typographic minus (U+2212), as in the app.
        expect(nbsp(formatMoneyAmount(-100, 'ru'))).toBe('−100');
        expect(formatMoneyAmount(-1200.5, 'en')).toBe('−1,200.50');
    });

    test('hours and minutes as people say them, as in the app', () => {
        expect(formatHours(7.5, t)).toBe('7 ч 30 мин');
        expect(formatHours(8, t)).toBe('8 ч');
        expect(formatHours(0.25, t)).toBe('15 мин');
        expect(formatHours(0, t)).toBe('0 мин');
        expect(formatMinutes(562, t)).toBe('9 ч 22 мин');
    });

    test('the business figure adds up: its part of the revenue plus the consumables', () => {
        expect(nbsp(salonShareWithConsumables(840, 100, 1940, 'ru', t) ?? '')).toBe('740 сом (38,1%) + расходники 100 сом');
        expect(salonShareWithConsumables(740, 0, 1940, 'ru', t)).toBeNull();
    });
});

describe('booking rows cannot be deleted', () => {
    const open = checkPermissions({ isOpen: true, isClosed: false });

    test('a manual row is deletable, a booking row is not (as in the app)', () => {
        expect(canDeleteShiftItem({ bookingId: null }, open)).toBe(true);
        expect(canDeleteShiftItem({ bookingId: 'booking-1' }, open)).toBe(false);
        expect(canDeleteShiftItem({ bookingId: null }, checkPermissions({ isOpen: false, isClosed: true }))).toBe(false);
    });
});

describe('closing a shift asks first', () => {
    test('the close button only opens the confirmation; confirming closes with the draft', async () => {
        const closeShift = jest.fn().mockResolvedValue(undefined);
        const items = [{ clientName: 'A', serviceName: 'S', serviceAmount: 1000, consumablesAmount: 0, bookingId: null }];
        const { result } = renderHook(() => useFinanceShiftActions({
            localItems: items,
            mutations: { openShift: jest.fn(), closeShift, isOpening: false, isClosing: false, isSaving: false },
            t: (_key, fallback) => fallback ?? '',
            // The shift of an earlier day: nobody is asked about.
            readAhead: () => null,
        }));
        act(() => result.current.handleCloseShift());
        expect(result.current.closeConfirmOpen).toBe(true);
        expect([result.current.closesToday, result.current.ahead]).toEqual([false, { waiting: 0, booked: 0, nextAt: null }]);
        expect(closeShift).not.toHaveBeenCalled();
        act(() => result.current.cancelCloseShift());
        expect(result.current.closeConfirmOpen).toBe(false);
        act(() => result.current.handleCloseShift());
        await act(async () => { await result.current.confirmCloseShift(); });
        expect(closeShift).toHaveBeenCalledWith(items);
        expect(result.current.closeConfirmOpen).toBe(false);
    });

    test('the master sees «Вам», the owner «Мастеру», with the turnover and client count', () => {
        mockLocale = 'ru';
        const onConfirm = jest.fn();
        const { rerender } = render(<CloseShiftConfirm open isOwnerView={false} closesToday={false} clientsCount={3} turnover={2500} masterShare={1500} onCancel={jest.fn()} onConfirm={onConfirm} />);
        expect(screen.getByText('Закрыть смену?')).toBeTruthy();
        expect(nbsp(document.body.textContent ?? '')).toContain('Клиентов: 3 · Выручка 2 500 сом · Вам 1 500 сом. После закрытия добавить клиентов нельзя.');
        fireEvent.click(screen.getByRole('button', { name: 'Закрыть смену' }));
        expect(onConfirm).toHaveBeenCalledTimes(1);
        rerender(<CloseShiftConfirm open isOwnerView closesToday={false} clientsCount={3} turnover={2500} masterShare={1500} onCancel={jest.fn()} onConfirm={onConfirm} />);
        expect(nbsp(document.body.textContent ?? '')).toContain('Мастеру 1 500 сом');
        // The shift of an earlier day says nothing about today.
        expect(document.body.textContent).not.toContain('на сегодня');
        rerender(<CloseShiftConfirm open isOwnerView closesToday clientsCount={3} turnover={2500} masterShare={1500} onCancel={jest.fn()} onConfirm={onConfirm} />);
        expect(document.body.textContent).toContain('Новые клиенты уже не смогут записаться к этому мастеру на сегодня.');
    });

    test('who is still ahead is read when the button is pressed, and the question waits for the answer', async () => {
        const ahead = { waiting: 2, booked: 1, nextAt: '2026-12-24T09:30:00Z' };
        let answer!: (value: StaffDayAhead) => void;
        const readAhead = jest.fn(() => new Promise<StaffDayAhead>((resolve) => { answer = resolve; }));
        const { result } = renderHook(() => useFinanceShiftActions({
            localItems: [], mutations: { openShift: jest.fn(), closeShift: jest.fn(), isOpening: false, isClosing: false, isSaving: false },
            t: (_key, fallback) => fallback ?? '', readAhead,
        }));
        expect(readAhead).not.toHaveBeenCalled();
        act(() => result.current.handleCloseShift());
        expect([result.current.closesToday, result.current.ahead]).toEqual([true, null]);
        await act(async () => answer(ahead));
        expect([result.current.closesToday, result.current.ahead]).toEqual([true, ahead]);
    });

    const NEXT = '2026-12-24T09:30:00Z'; // 15:30 in Bishkek
    test.each([
        ['nobody', { waiting: 0, booked: 0, nextAt: null }, []],
        ['nobody knows who', { waiting: 0, booked: 0, nextAt: null, unknown: true as const }, ['Не удалось проверить, кто ещё ждёт и записан на сегодня. Посмотрите записи, прежде чем закрывать.']],
        ['one in the queue', { waiting: 1, booked: 0, nextAt: null }, ['В очереди 1 человек: с закрытием смены его место отменится.']],
        ['two in the queue', { waiting: 2, booked: 0, nextAt: null }, ['В очереди 2 человека: с закрытием смены их места отменятся.']],
        ['one booking', { waiting: 0, booked: 1, nextAt: NEXT }, ['Впереди ещё 1 запись, ближайшая в 15:30: с закрытием смены она не отменится, клиент придёт.']],
        ['three bookings', { waiting: 0, booked: 3, nextAt: NEXT }, ['Впереди ещё 3 записи, ближайшая в 15:30: с закрытием смены они не отменятся, клиенты придут.']],
        ['both', { waiting: 5, booked: 5, nextAt: NEXT }, ['В очереди 5 человек: с закрытием смены их места отменятся.', 'Впереди ещё 5 записей, ближайшая в 15:30: с закрытием смены они не отменятся, клиенты придут.']],
    ])('closing today says what it means for the clients: %s ahead', (_who, ahead, lines) => {
        mockLocale = 'ru';
        const props = { open: true, isOwnerView: false, closesToday: true, clientsCount: 0, turnover: 0, masterShare: 0, onCancel: jest.fn(), onConfirm: jest.fn() };
        const { rerender } = render(<CloseShiftConfirm {...props} ahead={null} />);
        expect((screen.getByRole('button', { name: 'Не закрывать' }) as HTMLButtonElement).disabled).toBe(true);
        rerender(<CloseShiftConfirm {...props} ahead={ahead} timezone="Asia/Bishkek" />);
        const said = Array.from(document.querySelectorAll('[role="dialog"] p'), (line) => line.textContent);
        expect(said[0]).toMatch(/После закрытия добавить клиентов нельзя\.$/);
        expect(said.slice(1)).toEqual(['Новые клиенты уже не смогут записаться к вам на сегодня.', ...lines]);
        expect((screen.getByRole('button', { name: 'Закрыть смену' }) as HTMLButtonElement).disabled).toBe(false);
    });

    test('the close button does not look like the open button', () => {
        const base = { hasShift: true, isClosed: false, isDayOff: false, loading: false, saving: false, onOpenShift: jest.fn(), onCloseShift: jest.fn(), onRefresh: jest.fn() };
        render(<ShiftControls {...base} isOpen />);
        const close = screen.getByRole('button', { name: 'Закрыть смену' });
        expect(close.className).toContain('status-danger');
        render(<ShiftControls {...base} hasShift={false} isOpen={false} />);
        expect(screen.getByRole('button', { name: 'Открыть смену' }).className).not.toContain('status-danger');
    });
});
